import { getLocalClock } from '../../lib/localTime.js';
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  CompleteTaskSchema,
  CreateCategorySchema,
  CreateTaskProgressLogSchema,
  CreateTaskSchema,
  CreateTemplateSchema,
  LockInSchema,
  ReorderTasksSchema,
  SignOffTaskSchema,
  TogglePrioritySchema,
  UpdateCategorySchema,
  UpdateTaskSchema,
  UpdateTemplateSchema,
  computeCompanionIntegrity,
  computeSessionFocusMetrics,
  slugifyCategory,
  wouldCreateCycle,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  activityBuckets,
  companionDevices,
  idempotencyKeys,
  reports,
  storedFiles,
  taskBlockers,
  taskCategories,
  taskDependencies,
  taskProgressLogs,
  taskReschedules,
  tasks,
  taskSessions,
  taskTemplates,
  taskWorkOverrides,
  teamUpdates,
  users,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import { saveMultipartFile } from '../../lib/storage.js';

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function registerTaskRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function getBoardPayload() {
    const now = new Date();
    const todayStr = todayIsoDate();
    const startOfToday = new Date(`${todayStr}T00:00:00.000Z`);

    // Keep columns in deterministic creation order — never reorder teammates by performance
    const allUsers = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        timezone: users.timezone,
        availabilityStatus: users.availabilityStatus,
        landscapeTheme: users.landscapeTheme,
        landscapeMode: users.landscapeMode,
        landscapeDayNightAuto: users.landscapeDayNightAuto,
      })
      .from(users)
      .where(eq(users.isArchived, false))
      .orderBy(asc(users.createdAt));

    const allTasks = await db
      .select()
      .from(tasks)
      .where(and(ne(tasks.status, 'backlog'), isNull(tasks.deletedAt)))
      .orderBy(desc(tasks.isPriority), asc(tasks.dueAt));

    const backlogTasks = await db
      .select({ id: tasks.id, assigneeId: tasks.assigneeId })
      .from(tasks)
      .where(and(eq(tasks.status, 'backlog'), isNull(tasks.deletedAt)));

    const openBlockers = await db
      .select()
      .from(taskBlockers)
      .where(ne(taskBlockers.status, 'resolved'));

    const activeSessions = await db
      .select()
      .from(taskSessions)
      .where(eq(taskSessions.isActive, true));

    const pendingReschedules = await db
      .select()
      .from(taskReschedules)
      .where(eq(taskReschedules.approvalStatus, 'pending_peer'));

    const allCompanionDevices = await db
      .select({
        userId: companionDevices.userId,
        deviceType: companionDevices.deviceType,
        lastSeenAt: companionDevices.lastSeenAt,
      })
      .from(companionDevices)
      .where(isNull(companionDevices.revokedAt));

    const sessionByTaskId = new Map(activeSessions.map((s) => [s.taskId, s]));
    const pendingRescheduleByTaskId = new Map(pendingReschedules.map((r) => [r.taskId, r]));
    const blockersByTaskId = new Map<string, typeof openBlockers>();
    for (const b of openBlockers) {
      const list = blockersByTaskId.get(b.taskId) ?? [];
      list.push(b);
      blockersByTaskId.set(b.taskId, list);
    }

    const nowMs = now.getTime();
    const columns = allUsers.map((member) => {
      const myDevices = allCompanionDevices.filter((d) => d.userId === member.id);
      const myTrays = myDevices.filter((d) => d.deviceType === 'tray');
      const myExts = myDevices.filter((d) => d.deviceType === 'extension');
      const latestTrayAt = myTrays.reduce<Date | null>(
        (best, d) => (d.lastSeenAt && (!best || d.lastSeenAt > best) ? d.lastSeenAt : best),
        null
      );
      const latestExtAt = myExts.reduce<Date | null>(
        (best, d) => (d.lastSeenAt && (!best || d.lastSeenAt > best) ? d.lastSeenAt : best),
        null
      );
      const companionStatus = computeCompanionIntegrity({
        hasDesktopDevice: myTrays.length > 0,
        hasExtensionDevice: myExts.length > 0,
        desktopLastSeenAt: latestTrayAt,
        extensionLastSeenAt: latestExtAt,
        nowMs,
      });

      const memberTasks = allTasks.filter((t) => t.assigneeId === member.id);
      const overdue: any[] = [];
      const inProgress: any[] = [];
      const committedToday: any[] = [];
      const pendingSignoff: any[] = [];
      const doneToday: any[] = [];

      for (const task of memberTasks) {
        const rawSession = sessionByTaskId.get(task.id) ?? null;
        const activeSession = rawSession
          ? (() => {
              const wallElapsedSec = Math.max(
                rawSession.durationSeconds,
                Math.floor((nowMs - rawSession.startedAt.getTime()) / 1000)
              );
              const metrics = computeSessionFocusMetrics({
                focusedSeconds: rawSession.focusedSeconds,
                neutralSeconds: rawSession.neutralSeconds,
                distractedSeconds: rawSession.distractedSeconds,
                idleSeconds: rawSession.idleSeconds,
                unverifiedSeconds: rawSession.unverifiedSeconds,
                totalSessionDurationSec: wallElapsedSec,
              });
              return {
                ...rawSession,
                focusScore: metrics.focusScore,
                focusStatus: metrics.focusStatus,
                trackingCoveragePct: metrics.trackingCoveragePct,
                trackingMetrics: metrics,
              };
            })()
          : null;
        const pendingReschedule = pendingRescheduleByTaskId.get(task.id) ?? null;
        const activeBlockers = blockersByTaskId.get(task.id) ?? [];
        const enriched = {
          ...task,
          activeSession,
          pendingReschedule,
          activeBlockers,
        };

        if (task.status === 'done') {
          if (task.completedAt && task.completedAt >= startOfToday) {
            doneToday.push(enriched);
          }
          continue;
        }
        if (task.status === 'pending_signoff') {
          pendingSignoff.push(enriched);
          continue;
        }
        if (task.status === 'in_progress') {
          inProgress.push(enriched);
          continue;
        }
        if (task.dueAt < now) {
          overdue.push(enriched);
          continue;
        }
        if (task.status === 'committed_today') {
          committedToday.push(enriched);
        }
      }

      return {
        member: {
          ...member,
          companionStatus,
        },
        overdue,
        inProgress,
        committedToday,
        pendingSignoff,
        doneToday,
        backlogCount: backlogTasks.filter((b) => b.assigneeId === member.id).length,
      };
    });

    return {
      serverTime: now.toISOString(),
      dailyCommitCap: config.DAILY_COMMIT_CAP,
      columns,
    };
  }

  app.get('/api/board', { preHandler: authenticateRequest }, async () => {
    return getBoardPayload();
  });

  app.get('/api/tasks', { preHandler: authenticateRequest }, async (request) => {
    const query = request.query as { scope?: string; assigneeId?: string };
    const scope = query.scope ?? 'all';
    const userId = request.authUser!.userId;
    const conditions = [isNull(tasks.deletedAt)];

    if (query.assigneeId) {
      conditions.push(eq(tasks.assigneeId, query.assigneeId));
    }

    if (scope === 'backlog') {
      conditions.push(eq(tasks.status, 'backlog'));
    } else if (scope === 'upcoming') {
      conditions.push(inArray(tasks.status, ['backlog', 'committed_today']));
    } else if (scope === 'mine') {
      conditions.push(eq(tasks.assigneeId, userId));
    } else if (scope === 'assigned_by_me') {
      conditions.push(and(eq(tasks.creatorId, userId), ne(tasks.assigneeId, userId))!);
    } else if (scope === 'awaiting_review') {
      conditions.push(eq(tasks.status, 'pending_signoff'));
    } else if (scope === 'completed') {
      conditions.push(eq(tasks.status, 'done'));
    } else if (scope === 'overdue') {
      conditions.push(ne(tasks.status, 'done'));
      conditions.push(ne(tasks.status, 'pending_signoff'));
    }

    let rows = await db
      .select()
      .from(tasks)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(tasks.sortOrder), asc(tasks.dueAt));

    if (scope === 'overdue') {
      const nowMs = Date.now();
      rows = rows.filter((t) => t.dueAt.getTime() < nowMs);
    } else if (scope === 'today') {
      const todayKey = new Date().toISOString().slice(0, 10);
      rows = rows.filter(
        (t) =>
          t.committedDate === todayKey ||
          t.status === 'in_progress' ||
          t.status === 'committed_today'
      );
    }

    return { serverTime: new Date().toISOString(), tasks: rows };
  });

  app.post('/api/tasks/reorder', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = ReorderTasksSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const userId = request.authUser!.userId;
    await Promise.all(
      parsed.data.taskIds.map((taskId, idx) =>
        db
          .update(tasks)
          .set({ sortOrder: idx, updatedAt: new Date() })
          .where(and(eq(tasks.id, taskId), or(eq(tasks.assigneeId, userId), eq(tasks.creatorId, userId))))
      )
    );
    hub.emitWorkspace('board:refresh', { userId });
    return { reordered: true };
  });

  app.post('/api/tasks/:id/duplicate', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [orig] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!orig) return reply.code(404).send({ error: 'NOT_FOUND' });

    const newDue = new Date(Math.max(Date.now() + 86_400_000, orig.dueAt.getTime()));
    const [copy] = await db
      .insert(tasks)
      .values({
        title: `${orig.title} (copy)`.slice(0, 200),
        description: orig.description,
        category: orig.category,
        categoryId: orig.categoryId,
        subcategoryId: orig.subcategoryId,
        subcategoryName: orig.subcategoryName,
        creatorId: request.authUser!.userId,
        assigneeId: orig.assigneeId,
        status: 'backlog',
        isPersonalDraft: true,
        isPriority: false,
        priorityLevel: orig.priorityLevel,
        dueAt: newDue,
        originalDueAt: newDue,
        expectedMinutes: orig.expectedMinutes,
        originalExpectedMinutes: orig.expectedMinutes,
        requireProof: orig.requireProof,
        proofType: orig.proofType,
        requirePeerSignoff: orig.requirePeerSignoff,
        reviewerId: orig.reviewerId,
        tags: orig.tags,
        subtasks: (orig.subtasks ?? []).map((s) => ({ ...s, done: false })),
        acceptanceCriteria: orig.acceptanceCriteria,
        referenceLinks: orig.referenceLinks,
      })
      .returning();

    hub.emitWorkspace('task:created', { task: copy });
    return reply.code(201).send({ task: copy });
  });

  app.post('/api/tasks/:id/progress-log', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = CreateTaskProgressLogSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'NOT_FOUND' });

    const [entry] = await db
      .insert(taskProgressLogs)
      .values({
        taskId: id,
        authorId: request.authUser!.userId,
        kind: 'progress',
        note: parsed.data.note,
      })
      .returning();

    if (parsed.data.shareToTeam) {
      await db.insert(teamUpdates).values({
        authorId: request.authUser!.userId,
        updateType: 'progress',
        body: parsed.data.note,
        taskId: id,
      });
      hub.emitWorkspace('updates:created', { taskId: id });
    }

    hub.emitWorkspace('task:updated', { taskId: id });
    return reply.code(201).send({
      log: { ...entry, authorName: request.authUser!.name },
    });
  });

  app.get('/api/tasks/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'NOT_FOUND' });

    const [sessions, reschedules, overrides, taskReports, blockers, dependencies, progressLogs] = await Promise.all([
      db.select().from(taskSessions).where(eq(taskSessions.taskId, id)).orderBy(desc(taskSessions.startedAt)),
      db.select().from(taskReschedules).where(eq(taskReschedules.taskId, id)).orderBy(desc(taskReschedules.createdAt)),
      db.select().from(taskWorkOverrides).where(eq(taskWorkOverrides.taskId, id)).orderBy(desc(taskWorkOverrides.createdAt)),
      db
        .select()
        .from(reports)
        .where(
          and(
            eq(reports.taskId, id),
            or(
              eq(reports.senderId, request.authUser!.userId),
              isNull(reports.recipientId),
              eq(reports.recipientId, request.authUser!.userId)
            )
          )
        )
        .orderBy(desc(reports.createdAt)),
      db.select().from(taskBlockers).where(eq(taskBlockers.taskId, id)).orderBy(desc(taskBlockers.createdAt)),
      db.select().from(taskDependencies).where(eq(taskDependencies.taskId, id)),
      db
        .select({ log: taskProgressLogs, authorName: users.name })
        .from(taskProgressLogs)
        .innerJoin(users, eq(taskProgressLogs.authorId, users.id))
        .where(eq(taskProgressLogs.taskId, id))
        .orderBy(desc(taskProgressLogs.createdAt)),
    ]);

    const latestSessionIds = sessions.slice(0, 5).map((s) => s.id);
    const recentBuckets =
      latestSessionIds.length > 0
        ? await db
            .select()
            .from(activityBuckets)
            .where(inArray(activityBuckets.sessionId, latestSessionIds))
            .orderBy(asc(activityBuckets.startedAt))
        : [];

    const nowMs = Date.now();
    const totalSessionDurationSec = sessions.reduce((acc, s) => {
      const endMs = s.endedAt ? s.endedAt.getTime() : nowMs;
      return acc + Math.max(s.durationSeconds, Math.max(0, Math.floor((endMs - s.startedAt.getTime()) / 1000)));
    }, 0);
    const focusMetrics = computeSessionFocusMetrics({
      focusedSeconds: sessions.reduce((a, s) => a + s.focusedSeconds, 0),
      neutralSeconds: sessions.reduce((a, s) => a + s.neutralSeconds, 0),
      distractedSeconds: sessions.reduce((a, s) => a + s.distractedSeconds, 0),
      idleSeconds: sessions.reduce((a, s) => a + s.idleSeconds, 0),
      unverifiedSeconds: sessions.reduce((a, s) => a + s.unverifiedSeconds, 0),
      totalSessionDurationSec,
    });

    return {
      serverTime: new Date().toISOString(),
      task,
      sessions,
      reschedules,
      overrides,
      reports: taskReports,
      blockers,
      dependencies,
      progressLogs: progressLogs.map((p) => ({
        ...p.log,
        authorName: p.authorName,
      })),
      activityTimeline: recentBuckets,
      focusMetrics,
    };
  });

  app.post('/api/tasks', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const creatorId = request.authUser!.userId;
    const assigneeId = parsed.data.assigneeId ?? creatorId;

    const [assignee] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, assigneeId)).limit(1);
    if (!assignee) return reply.code(404).send({ error: 'ASSIGNEE_NOT_FOUND' });

    const dueAtDate = new Date(parsed.data.dueAt);
    if (Number.isNaN(dueAtDate.getTime()) || dueAtDate.getTime() < Date.now() - 120_000) {
      return reply.code(400).send({
        error: 'PAST_DEADLINE',
        message: 'Deadline cannot be in the past.',
      });
    }

    if (parsed.data.reviewerId && parsed.data.reviewerId === assigneeId) {
      return reply.code(400).send({
        error: 'SELF_APPROVAL_NOT_ALLOWED',
        message: 'A teammate must review the task; self-approval is not allowed.',
      });
    }

    let status: 'backlog' | 'committed_today' = 'backlog';
    let committedDate: string | null = null;
    if (parsed.data.commitToday) {
      const committed = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.assigneeId, assigneeId), eq(tasks.status, 'committed_today')));
      if (committed.length >= config.DAILY_COMMIT_CAP) {
        return reply.code(409).send({
          error: 'DAILY_COMMIT_CAP_REACHED',
          message: `Daily Lock-In cap of ${config.DAILY_COMMIT_CAP} committed tasks reached.`,
        });
      }
      status = 'committed_today';
      committedDate = todayIsoDate();
    }

    const effectivePriorityLevel =
      parsed.data.priorityLevel ?? (parsed.data.isPriority ? 'high' : 'normal');
    const isPriority =
      Boolean(parsed.data.isPriority) ||
      effectivePriorityLevel === 'urgent' ||
      effectivePriorityLevel === 'high';

    const categoryKey = parsed.data.categoryId ?? parsed.data.category ?? 'general';

    const [created] = await db
      .insert(tasks)
      .values({
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        category: parsed.data.category ?? categoryKey,
        categoryId: categoryKey,
        subcategoryId: parsed.data.subcategoryId ?? null,
        subcategoryName: parsed.data.subcategoryName ?? null,
        creatorId,
        assigneeId,
        status,
        isPriority,
        priorityLevel: effectivePriorityLevel,
        prioritySetAt: isPriority ? new Date() : null,
        committedDate,
        dueAt: dueAtDate,
        originalDueAt: dueAtDate,
        expectedMinutes: parsed.data.expectedMinutes,
        originalExpectedMinutes: parsed.data.expectedMinutes,
        requireProof: Boolean(parsed.data.requireProof),
        proofType: parsed.data.proofType ?? 'any',
        requirePeerSignoff: Boolean(parsed.data.requirePeerSignoff),
        reviewerId: parsed.data.reviewerId ?? null,
        scheduledStartAt: parsed.data.scheduledStartAt ? new Date(parsed.data.scheduledStartAt) : null,
        reminderMinutesBefore: parsed.data.reminderMinutesBefore ?? null,
        recurrenceRule: parsed.data.recurrenceRule ?? 'none',
        tags: parsed.data.tags ?? [],
        subtasks: parsed.data.subtasks ?? [],
        acceptanceCriteria: parsed.data.acceptanceCriteria ?? null,
        referenceLinks: parsed.data.referenceLinks ?? [],
        relatedReportId: parsed.data.relatedReportId ?? null,
        templateId: parsed.data.templateId ?? null,
      })
      .returning();

    if (parsed.data.dependsOnTaskId) {
      const existingEdges = await db.select().from(taskDependencies);
      if (!wouldCreateCycle(existingEdges, created.id, parsed.data.dependsOnTaskId)) {
        await db
          .insert(taskDependencies)
          .values({
            taskId: created.id,
            dependsOnTaskId: parsed.data.dependsOnTaskId,
            createdBy: creatorId,
          })
          .onConflictDoNothing();
      }
    }

    // Track category & template frequency organically
    if (categoryKey) {
      await db
        .update(taskCategories)
        .set({ usageCount: sql`${taskCategories.usageCount} + 1` })
        .where(eq(taskCategories.id, categoryKey))
        .catch(() => {});
    }
    if (parsed.data.subcategoryId) {
      await db
        .update(taskCategories)
        .set({ usageCount: sql`${taskCategories.usageCount} + 1` })
        .where(eq(taskCategories.id, parsed.data.subcategoryId))
        .catch(() => {});
    }
    if (parsed.data.templateId) {
      await db
        .update(taskTemplates)
        .set({ usageCount: sql`${taskTemplates.usageCount} + 1`, updatedAt: new Date() })
        .where(eq(taskTemplates.id, parsed.data.templateId))
        .catch(() => {});
    }

    hub.emitWorkspace('task:created', { task: created });

    if (assigneeId !== creatorId) {
      await notificationService.dispatch({
        userId: assigneeId,
        type: 'task_assigned',
        title: `${request.authUser!.name} assigned you a task`,
        body: `"${created.title}" — due ${created.dueAt.toISOString()}`,
        taskId: created.id,
        actorId: creatorId,
      });
    }

    return reply.code(201).send({ task: created });
  });

  app.patch('/api/tasks/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [existing] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });

    const [updated] = await db
      .update(tasks)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();

    hub.emitWorkspace('task:updated', { task: updated });
    return { task: updated };
  });

  app.patch('/api/tasks/:id/reassign', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { assigneeId?: string };
    if (!body.assigneeId) return reply.code(400).send({ error: 'ASSIGNEE_REQUIRED' });

    const [targetUser] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, body.assigneeId))
      .limit(1);
    if (!targetUser) return reply.code(404).send({ error: 'ASSIGNEE_NOT_FOUND' });

    const [existing] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.status === 'in_progress') {
      return reply.code(409).send({ error: 'PAUSE_BEFORE_REASSIGN' });
    }

    const [updated] = await db
      .update(tasks)
      .set({ assigneeId: targetUser.id, updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();

    if (targetUser.id !== request.authUser!.userId) {
      await notificationService.dispatch({
        userId: targetUser.id,
        type: 'task_reassigned',
        title: `${request.authUser!.name} reassigned a task to you`,
        body: `"${updated.title}"`,
        taskId: updated.id,
        actorId: request.authUser!.userId,
      });
    }

    hub.emitWorkspace('task:reassigned', {
      task: updated,
      fromUserId: existing.assigneeId,
      toUserId: targetUser.id,
    });
    return { task: updated };
  });

  app.delete('/api/tasks/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.status === 'in_progress') {
      return reply.code(409).send({ error: 'PAUSE_BEFORE_DELETE' });
    }

    // Soft-delete preserves historical session, estimation, and receipt integrity
    const [archived] = await db
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();
    hub.emitWorkspace('task:deleted', { taskId: id });
    return { task: archived };
  });

  app.patch('/api/tasks/:id/priority', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = TogglePrioritySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const nextLevel =
      parsed.data.priorityLevel ?? (parsed.data.isPriority ? 'high' : 'normal');
    const nextFlag =
      parsed.data.isPriority !== undefined
        ? parsed.data.isPriority
        : nextLevel === 'urgent' || nextLevel === 'high';

    const [updated] = await db
      .update(tasks)
      .set({
        isPriority: nextFlag,
        priorityLevel: nextLevel,
        prioritySetAt: nextFlag ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, id))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });

    hub.emitWorkspace('task:updated', { task: updated });
    return { task: updated };
  });

  // Categories CRUD (searchable, customizable, archivable without breaking historical tasks)
  app.get('/api/categories', { preHandler: authenticateRequest }, async (request) => {
    const query = request.query as { includeArchived?: string };
    const rows = await db
      .select()
      .from(taskCategories)
      .where(query.includeArchived === 'true' ? undefined : eq(taskCategories.isArchived, false))
      .orderBy(desc(taskCategories.usageCount), asc(taskCategories.sortOrder), asc(taskCategories.name));
    return { categories: rows };
  });

  app.post('/api/categories', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const slug = slugifyCategory(parsed.data.name) || `cat-${Date.now()}`;
    const existing = await db
      .select()
      .from(taskCategories)
      .where(
        and(
          eq(taskCategories.slug, slug),
          parsed.data.parentId
            ? eq(taskCategories.parentId, parsed.data.parentId)
            : isNull(taskCategories.parentId)
        )
      )
      .limit(1);
    if (existing.length > 0 && !existing[0].isArchived) {
      return reply.code(409).send({
        error: 'DUPLICATE_CATEGORY',
        message: `Category "${parsed.data.name}" already exists.`,
      });
    }

    const id = parsed.data.parentId
      ? `sub-${slug}-${Date.now().toString(36)}`
      : `cat-${slug}-${Date.now().toString(36)}`;
    const [created] = await db
      .insert(taskCategories)
      .values({
        id,
        slug,
        name: parsed.data.name,
        parentId: parsed.data.parentId ?? null,
        icon: parsed.data.icon,
        color: parsed.data.color,
        sortOrder: 500,
        usageCount: 1,
        isDefault: false,
        isArchived: false,
        createdBy: request.authUser!.userId,
      })
      .returning();

    return reply.code(201).send({ category: created });
  });

  app.patch('/api/categories/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const updates: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.name) {
      updates.slug = slugifyCategory(parsed.data.name);
    }
    const [updated] = await db
      .update(taskCategories)
      .set(updates)
      .where(eq(taskCategories.id, id))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { category: updated };
  });

  // Reusable Task Templates CRUD
  app.get('/api/templates', { preHandler: authenticateRequest }, async (request) => {
    const query = request.query as { includeArchived?: string };
    const rows = await db
      .select()
      .from(taskTemplates)
      .where(query.includeArchived === 'true' ? undefined : eq(taskTemplates.isArchived, false))
      .orderBy(desc(taskTemplates.usageCount), asc(taskTemplates.name));
    return { templates: rows };
  });

  app.post('/api/templates', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateTemplateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [created] = await db
      .insert(taskTemplates)
      .values({
        ...parsed.data,
        isDefault: false,
        isArchived: false,
        createdBy: request.authUser!.userId,
      })
      .returning();
    return reply.code(201).send({ template: created });
  });

  app.patch('/api/templates/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateTemplateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [updated] = await db
      .update(taskTemplates)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(taskTemplates.id, id))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { template: updated };
  });

  app.post('/api/templates/:id/duplicate', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [src] = await db.select().from(taskTemplates).where(eq(taskTemplates.id, id)).limit(1);
    if (!src) return reply.code(404).send({ error: 'NOT_FOUND' });

    const [copy] = await db
      .insert(taskTemplates)
      .values({
        name: `${src.name} Copy`.slice(0, 80),
        titlePrefix: src.titlePrefix,
        descriptionTemplate: src.descriptionTemplate,
        categoryId: src.categoryId,
        subcategoryId: src.subcategoryId,
        expectedMinutes: src.expectedMinutes,
        priorityLevel: src.priorityLevel,
        requireProof: src.requireProof,
        proofType: src.proofType,
        requirePeerSignoff: src.requirePeerSignoff,
        checklist: src.checklist,
        usageCount: 0,
        isDefault: false,
        isArchived: false,
        createdBy: request.authUser!.userId,
      })
      .returning();
    return reply.code(201).send({ template: copy });
  });

  app.post('/api/tasks/lock-in', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = LockInSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const userId = request.authUser!.userId;
    const todayStr = todayIsoDate();

    const result = await db.transaction(async (tx) => {
      const currentCommitted = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.assigneeId, userId), eq(tasks.status, 'committed_today')));

      const existingIds = new Set(currentCommitted.map((t) => t.id));
      const newTaskIds = parsed.data.taskIds.filter((id) => !existingIds.has(id));

      if (currentCommitted.length + newTaskIds.length > config.DAILY_COMMIT_CAP) {
        return { error: 'DAILY_COMMIT_CAP_REACHED' as const };
      }

      const targetTasks = await tx
        .select()
        .from(tasks)
        .where(and(inArray(tasks.id, parsed.data.taskIds), eq(tasks.assigneeId, userId)));

      if (targetTasks.length !== parsed.data.taskIds.length) {
        return { error: 'FORBIDDEN_OR_NOT_FOUND' as const };
      }

      const updated = await tx
        .update(tasks)
        .set({ status: 'committed_today', committedDate: todayStr, updatedAt: new Date() })
        .where(and(inArray(tasks.id, parsed.data.taskIds), eq(tasks.assigneeId, userId)))
        .returning();

      return { updated };
    });

    if ('error' in result) {
      return reply.code(result.error === 'DAILY_COMMIT_CAP_REACHED' ? 409 : 403).send({
        error: result.error,
        cap: config.DAILY_COMMIT_CAP,
      });
    }

    hub.emitWorkspace('board:refresh', { userId });
    return { tasks: result.updated };
  });

  async function startOrContinueTask(
    taskId: string,
    userId: string,
    mode: 'start' | 'continue'
  ) {
    return db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for('update');
      if (!task) return { error: 'NOT_FOUND' as const };
      if (task.assigneeId !== userId) return { error: 'FORBIDDEN' as const };
      if (task.status === 'done' || task.status === 'pending_signoff') {
        return { error: 'INVALID_STATE' as const };
      }
      if (task.status === 'in_progress') {
        return { error: 'ALREADY_IN_PROGRESS' as const };
      }
      if (mode === 'start' && task.needsContinueProgress) {
        return { error: 'REQUIRES_CONTINUE_PROGRESS' as const };
      }

      const active = await tx
        .select({ id: taskSessions.id })
        .from(taskSessions)
        .where(and(eq(taskSessions.userId, userId), eq(taskSessions.isActive, true)))
        .limit(1);
      if (active.length > 0) {
        return { error: 'ANOTHER_TASK_ACTIVE' as const };
      }

      const now = new Date();
      const [session] = await tx
        .insert(taskSessions)
        .values({
          taskId,
          userId,
          startedAt: now,
          lastHeartbeatAt: now,
          lastActiveInputAt: now,
          isActive: true,
        })
        .returning();

      const [updatedTask] = await tx
        .update(tasks)
        .set({
          status: 'in_progress',
          needsContinueProgress: false,
          committedDate: task.committedDate ?? todayIsoDate(),
          updatedAt: now,
        })
        .where(eq(tasks.id, taskId))
        .returning();

      return { task: updatedTask, session };
    });
  }

  app.post('/api/tasks/:id/start', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await startOrContinueTask(id, request.authUser!.userId, 'start');
    if ('error' in result) {
      const code = result.error === 'NOT_FOUND' ? 404 : result.error === 'FORBIDDEN' ? 403 : 409;
      return reply.code(code).send({ error: result.error });
    }
    hub.emitWorkspace('session:started', { task: result.task, session: result.session });
    return result;
  });

  app.post('/api/tasks/:id/continue', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await startOrContinueTask(id, request.authUser!.userId, 'continue');
    if ('error' in result) {
      const code = result.error === 'NOT_FOUND' ? 404 : result.error === 'FORBIDDEN' ? 403 : 409;
      return reply.code(code).send({ error: result.error });
    }
    hub.emitWorkspace('session:continued', { task: result.task, session: result.session });
    return result;
  });

  async function pauseActiveSessionForTask(
    taskId: string,
    userId: string,
    endReason: 'manual_pause' | 'idle_timeout' | 'day_rollover' | 'completed' | 'companion_disconnected',
    transaction?: Parameters<Parameters<Database['transaction']>[0]>[0],
  ) {
    async function pause(tx: Parameters<Parameters<Database['transaction']>[0]>[0]) {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
      if (!task) return { error: 'NOT_FOUND' as const };
      if (task.assigneeId !== userId) return { error: 'FORBIDDEN' as const };

      const [session] = await tx
        .select()
        .from(taskSessions)
        .where(
          and(
            eq(taskSessions.taskId, taskId),
            eq(taskSessions.userId, userId),
            eq(taskSessions.isActive, true)
          )
        )
        .limit(1);

      if (!session) {
        return { task, session: null };
      }

      const now = new Date();
      const elapsedSec = Math.max(
        session.durationSeconds,
        Math.floor((now.getTime() - session.startedAt.getTime()) / 1000)
      );
      const metrics = computeSessionFocusMetrics({
        focusedSeconds: session.focusedSeconds,
        neutralSeconds: session.neutralSeconds,
        distractedSeconds: session.distractedSeconds,
        idleSeconds: session.idleSeconds,
        unverifiedSeconds: session.unverifiedSeconds,
        totalSessionDurationSec: elapsedSec,
      });

      const [closedSession] = await tx
        .update(taskSessions)
        .set({
          isActive: false,
          endedAt: now,
          endReason,
          durationSeconds: elapsedSec,
          focusScore: metrics.focusScore,
        })
        .where(eq(taskSessions.id, session.id))
        .returning();

      const nextStatus = endReason === 'completed' ? task.status : 'committed_today';
      const [updatedTask] = await tx
        .update(tasks)
        .set({
          status: nextStatus,
          needsContinueProgress: endReason !== 'completed',
          actualSeconds: task.actualSeconds + elapsedSec,
          focusedSeconds: task.focusedSeconds + session.focusedSeconds,
          distractedSeconds: task.distractedSeconds + session.distractedSeconds,
          idleSeconds: task.idleSeconds + session.idleSeconds,
          unverifiedSeconds: task.unverifiedSeconds + session.unverifiedSeconds,
          updatedAt: now,
        })
        .where(eq(tasks.id, taskId))
        .returning();

      return { task: updatedTask, session: closedSession };
    }
    return transaction ? pause(transaction) : db.transaction(pause);
  }

  app.post('/api/tasks/:id/pause', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const result = await pauseActiveSessionForTask(id, request.authUser!.userId, 'manual_pause');
    if ('error' in result) {
      return reply.code(result.error === 'NOT_FOUND' ? 404 : 403).send({ error: result.error });
    }
    if (body.reason?.trim()) {
      await db.insert(taskProgressLogs).values({
        taskId: id,
        authorId: request.authUser!.userId,
        kind: 'pause_reason',
        note: `Paused: ${body.reason.trim().slice(0, 500)}`,
      });
    }
    hub.emitWorkspace('session:paused', { task: result.task, session: result.session });
    return result;
  });

  app.post('/api/tasks/:id/proof-upload', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (task.assigneeId !== request.authUser!.userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const filePart = await request.file();
    if (!filePart) return reply.code(400).send({ error: 'FILE_REQUIRED' });

    const saved = await saveMultipartFile(
      config.UPLOAD_DIR,
      filePart,
      config.MAX_UPLOAD_MB * 1024 * 1024
    );
    const [fileRow] = await db
      .insert(storedFiles)
      .values({
        uploaderId: request.authUser!.userId,
        storageKey: saved.storageKey,
        originalName: saved.originalName,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        purpose: 'proof',
      })
      .returning();

    return reply.code(201).send({ file: fileRow });
  });

  app.post('/api/tasks/:id/complete', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;
    const key = request.headers['idempotency-key'];
    const idempKey = typeof key === 'string' && key.length <= 48 ? 'complete:' + id + ':' + key : null;
    const parsed = CompleteTaskSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    const result = await db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!user) return { error: 'FORBIDDEN', code: 403 } as const;
      if (idempKey) {
        const [cached] = await tx.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.key, idempKey), eq(idempotencyKeys.userId, userId)));
        if (cached) return { cached: cached.responseJson };
      }
      const [existing] = await tx.select().from(tasks).where(and(eq(tasks.id, id), isNull(tasks.deletedAt))).for('update');
      if (!existing) return { error: 'NOT_FOUND', code: 404 } as const;
      if (existing.assigneeId !== userId) return { error: 'FORBIDDEN', code: 403 } as const;
      if (existing.status === 'done' || existing.status === 'pending_signoff') return { error: 'ALREADY_SUBMITTED', code: 409 } as const;
      const proofIds =
        parsed.data.proofFileIds && parsed.data.proofFileIds.length > 0
          ? parsed.data.proofFileIds
          : parsed.data.proofFileId
            ? [parsed.data.proofFileId]
            : [];
      if (existing.requireProof && !parsed.data.proofNote?.trim() && !parsed.data.proofUrl?.trim() && proofIds.length === 0 && !existing.proofFileId) {
        return { error: 'PROOF_REQUIRED', code: 400, message: 'This task requires a completion note, link, or screenshot upload.' } as const;
      }
      await pauseActiveSessionForTask(id, userId, 'completed', tx);
      const now = new Date();
      const nextStatus = existing.requirePeerSignoff ? 'pending_signoff' : 'done';
      const [task] = await tx.update(tasks).set({
        status: nextStatus, needsContinueProgress: false,
        proofNote: parsed.data.proofNote ?? existing.proofNote,
        proofUrl: parsed.data.proofUrl ?? existing.proofUrl,
        proofFileId: proofIds[0] ?? parsed.data.proofFileId ?? existing.proofFileId,
        attachmentFileIds: proofIds.length > 0 ? proofIds : existing.attachmentFileIds,
        completedAt: nextStatus === 'done' ? now : null, updatedAt: now,
      }).where(eq(tasks.id, id)).returning();
      const myTasks = await tx.select().from(tasks).where(and(eq(tasks.assigneeId, userId), isNull(tasks.deletedAt)));
      const day = getLocalClock(now, user.timezone).date;
      const daily = myTasks.filter((item) => item.committedDate === day
        || (['committed_today', 'in_progress', 'pending_signoff'].includes(item.status) && (!item.committedDate || item.committedDate <= day))
        || (item.completedAt && item.committedDate && item.committedDate <= day && getLocalClock(item.completedAt, user.timezone).date === day));
      const done = daily.filter((item) => item.status === 'done');
      const allDailyCompleted = nextStatus === 'done' && done.some((item) => item.id === id) && daily.length === done.length;
      const sessions = done.length ? await tx.select().from(taskSessions).where(and(
        inArray(taskSessions.taskId, done.map((item) => item.id)), eq(taskSessions.userId, userId), eq(taskSessions.isActive, false),
      )) : [];
      const todaySessions = sessions.filter((session) => session.endedAt && getLocalClock(session.endedAt, user.timezone).date === day);
      const metrics = computeSessionFocusMetrics({
        focusedSeconds: todaySessions.reduce((sum, session) => sum + session.focusedSeconds, 0),
        neutralSeconds: todaySessions.reduce((sum, session) => sum + session.neutralSeconds, 0),
        distractedSeconds: todaySessions.reduce((sum, session) => sum + session.distractedSeconds, 0),
        idleSeconds: todaySessions.reduce((sum, session) => sum + session.idleSeconds, 0),
        unverifiedSeconds: todaySessions.reduce((sum, session) => sum + session.unverifiedSeconds, 0),
        totalSessionDurationSec: todaySessions.reduce((sum, session) => sum + session.durationSeconds, 0),
      });
      const response = { task, allDailyCompleted, daily: {
        total: daily.length, completed: done.length, date: day,
        focusedSeconds: todaySessions.reduce((sum, session) => sum + session.focusedSeconds, 0),
        focusPercent: metrics.focusScore,
      } };
      if (idempKey) await tx.insert(idempotencyKeys).values({ key: idempKey, userId, responseJson: response }).onConflictDoNothing();
      return { response };
    });
    if ('code' in result && result.code) return reply.code(result.code).send({ error: result.error, message: result.message });
    if ('cached' in result) return result.cached;
    const response = result.response!;
    hub.emitWorkspace('task:completed', response);
    const peers = await db.select({ id: users.id }).from(users).where(and(ne(users.id, userId), eq(users.isArchived, false)));
    const pending = response.task.status === 'pending_signoff';
    void notificationService.dispatchToMany(peers.map((peer) => peer.id), {
      type: pending ? 'signoff_requested' : 'task_completed',
      title: request.authUser!.name + (pending ? ' requested peer sign-off' : ' completed a task'),
      body: response.task.title, taskId: id, actorId: userId, actionRequired: pending, sendEmail: false,
    }).catch((error) => app.log.error(error, 'Completion notification'));
    return response;
  });

  app.post('/api/tasks/:id/sign-off', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = SignOffTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const reviewerId = request.authUser!.userId;
    const [existing] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.assigneeId === reviewerId) {
      return reply.code(403).send({ error: 'CANNOT_SELF_SIGNOFF' });
    }
    if (existing.reviewerId && existing.reviewerId !== reviewerId) {
      return reply.code(403).send({ error: 'DESIGNATED_REVIEWER_ONLY' });
    }
    if (existing.status !== 'pending_signoff') {
      return reply.code(409).send({ error: 'TASK_NOT_PENDING_SIGNOFF' });
    }

    const approved = parsed.data.decision === 'approve';
    const now = new Date();
    const [updated] = await db
      .update(tasks)
      .set({
        status: approved ? 'done' : 'committed_today',
        signedOffBy: approved ? reviewerId : null,
        signedOffAt: approved ? now : null,
        completedAt: approved ? now : null,
        updatedAt: now,
      })
      .where(eq(tasks.id, id))
      .returning();

    await notificationService.resolveActionNotifications({
      taskId: id,
      types: ['signoff_requested'],
    });

    await notificationService.dispatch({
      userId: existing.assigneeId,
      type: approved ? 'signoff_approved' : 'signoff_rejected',
      title: approved
        ? `${request.authUser!.name} verified your task`
        : `${request.authUser!.name} requested changes`,
      body: parsed.data.comment
        ? `"${existing.title}" — ${parsed.data.comment}`
        : `"${existing.title}"`,
      taskId: existing.id,
      actorId: reviewerId,
    });

    hub.emitWorkspace('task:updated', { task: updated });
    return { task: updated };
  });
}
