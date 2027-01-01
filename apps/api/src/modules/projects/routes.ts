import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import {
  CreateProjectCheckInSchema,
  CreateProjectSchema,
  InviteProjectMemberSchema,
  LinkProjectTaskSchema,
  RespondProjectInviteSchema,
  ToggleProjectMemberCompleteSchema,
  UpdateProjectSchema,
  computeProjectCollaborationSummary,
  type ProjectMemberStatus,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  projectCheckIns,
  projectMembers,
  projectTasks,
  projects,
  tasks,
  users,
} from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

export function registerProjectRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function hydrateProjects(statusFilter?: string) {
    const projectRows =
      statusFilter && statusFilter !== 'all'
        ? await db
            .select()
            .from(projects)
            .where(eq(projects.status, statusFilter))
            .orderBy(desc(projects.updatedAt), desc(projects.createdAt))
        : await db
            .select()
            .from(projects)
            .orderBy(desc(projects.updatedAt), desc(projects.createdAt));

    if (projectRows.length === 0) return [];

    const [allUsers, allMembers, allLinks, allTasks, allCheckIns] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          displayName: users.displayName,
          avatarInitials: users.avatarInitials,
        })
        .from(users),
      db.select().from(projectMembers).orderBy(asc(projectMembers.createdAt)),
      db.select().from(projectTasks).orderBy(asc(projectTasks.createdAt)),
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          status: tasks.status,
          assigneeId: tasks.assigneeId,
          dueAt: tasks.dueAt,
        })
        .from(tasks)
        .where(isNull(tasks.deletedAt)),
      db.select().from(projectCheckIns).orderBy(desc(projectCheckIns.createdAt)),
    ]);

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const taskById = new Map(allTasks.map((t) => [t.id, t]));

    return projectRows.map((p) => {
      const creator = userById.get(p.creatorId);
      const members = allMembers
        .filter((m) => m.projectId === p.id)
        .map((m) => {
          const u = userById.get(m.userId);
          return {
            id: m.id,
            userId: m.userId,
            name: u?.displayName || u?.name || 'Teammate',
            avatarInitials: u?.avatarInitials || (u?.name ?? 'TM').slice(0, 2).toUpperCase(),
            role: m.role as 'owner' | 'collaborator',
            status: m.status as ProjectMemberStatus,
            joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
            completedAt: m.completedAt ? m.completedAt.toISOString() : null,
          };
        });

      const linkedTasks = allLinks
        .filter((l) => l.projectId === p.id)
        .map((l) => {
          const t = taskById.get(l.taskId);
          if (!t) return null;
          const assignee = userById.get(t.assigneeId);
          return {
            id: t.id,
            title: t.title,
            status: t.status,
            assigneeId: t.assigneeId,
            assigneeName: assignee?.displayName || assignee?.name || 'Teammate',
            dueAt: t.dueAt.toISOString(),
          };
        })
        .filter((t): t is NonNullable<typeof t> => t !== null);

      const checkIns = allCheckIns
        .filter((c) => c.projectId === p.id)
        .slice(0, 30)
        .map((c) => {
          const author = userById.get(c.authorId);
          return {
            id: c.id,
            authorId: c.authorId,
            authorName: author?.displayName || author?.name || 'Teammate',
            note: c.note,
            createdAt: c.createdAt.toISOString(),
          };
        });

      const collaboration = computeProjectCollaborationSummary(p.requiredPeople, members);

      return {
        id: p.id,
        title: p.title,
        description: p.description,
        category: p.category,
        creatorId: p.creatorId,
        creatorName: creator?.displayName || creator?.name || 'Teammate',
        requiredPeople: p.requiredPeople,
        status: p.status as 'active' | 'completed' | 'archived',
        dueAt: p.dueAt ? p.dueAt.toISOString() : null,
        completedAt: p.completedAt ? p.completedAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        members,
        linkedTasks,
        checkIns,
        collaboration,
      };
    });
  }

  async function hydrateOneProject(projectId: string) {
    const all = await hydrateProjects('all');
    return all.find((p) => p.id === projectId) ?? null;
  }

  async function reconcileProjectCompletion(projectId: string, actorId: string) {
    const [proj] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!proj || proj.status === 'archived') return;

    const members = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, projectId));

    const summary = computeProjectCollaborationSummary(proj.requiredPeople, members);

    if (summary.isQuorumCompleted && proj.status !== 'completed') {
      await db
        .update(projects)
        .set({ status: 'completed', completedAt: new Date(), updatedAt: new Date() })
        .where(eq(projects.id, projectId));

      // Notify creator and collaborators that the project hit quorum completion
      const recipients = new Set<string>([proj.creatorId, ...members.map((m) => m.userId)]);
      recipients.delete(actorId);
      for (const uid of recipients) {
        await notificationService
          .dispatch({
            userId: uid,
            type: 'project_completed',
            title: `Project completed (${summary.completionRatioLabel})`,
            body: `"${proj.title}" reached all required collaborators.`,
            actorId,
            actionRequired: false,
          })
          .catch(() => {});
      }
    } else if (!summary.isQuorumCompleted && proj.status === 'completed') {
      await db
        .update(projects)
        .set({ status: 'active', completedAt: null, updatedAt: new Date() })
        .where(eq(projects.id, projectId));
    }
  }

  function broadcastUpdate(projectId?: string) {
    hub.emitWorkspace('projects:updated', { projectId: projectId ?? null });
  }

  app.get('/api/projects', { preHandler: authenticateRequest }, async (request) => {
    const query = (request.query ?? {}) as { status?: string };
    const allowed = new Set(['active', 'completed', 'archived', 'all']);
    const statusFilter = query.status && allowed.has(query.status) ? query.status : 'all';
    const list = await hydrateProjects(statusFilter);
    return { projects: list };
  });

  app.get('/api/projects/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = await hydrateOneProject(id);
    if (!project) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
    }
    return { project };
  });

  app.post('/api/projects', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const creatorId = request.authUser!.userId as string;
    const creatorName = request.authUser!.name as string;
    const now = new Date();

    const [created] = await db
      .insert(projects)
      .values({
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        category: parsed.data.category,
        creatorId,
        requiredPeople: parsed.data.requiredPeople,
        status: 'active',
        dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
      })
      .returning();

    // Creator automatically joins as owner
    await db
      .insert(projectMembers)
      .values({
        projectId: created.id,
        userId: creatorId,
        role: 'owner',
        status: 'joined',
        joinedAt: now,
      })
      .onConflictDoNothing();

    // Invite selected teammates
    const uniqueInvites = Array.from(
      new Set((parsed.data.invitedUserIds ?? []).filter((uid) => uid !== creatorId))
    );
    for (const uid of uniqueInvites) {
      await db
        .insert(projectMembers)
        .values({
          projectId: created.id,
          userId: uid,
          role: 'collaborator',
          status: 'invited',
        })
        .onConflictDoNothing();

      await notificationService
        .dispatch({
          userId: uid,
          type: 'project_invite',
          title: `Project invite (${parsed.data.requiredPeople} people needed)`,
          body: `${creatorName} invited you to collaborate on "${created.title}".`,
          actorId: creatorId,
          actionRequired: true,
        })
        .catch(() => {});
    }

    const hydrated = await hydrateOneProject(created.id);
    broadcastUpdate(created.id);
    return reply.code(201).send({ project: hydrated });
  });

  app.patch('/api/projects/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = UpdateProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [existing] = await db.select().from(projects).where(eq(projects.id, id));
    if (!existing) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
    }
    const userId = request.authUser!.userId as string;
    if (parsed.data.status === 'archived' && existing.creatorId !== userId) {
      return reply
        .code(403)
        .send({ error: 'FORBIDDEN', message: 'Only the project owner can archive it.' });
    }

    const updateValues: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) updateValues.title = parsed.data.title;
    if (parsed.data.description !== undefined) updateValues.description = parsed.data.description;
    if (parsed.data.category !== undefined) updateValues.category = parsed.data.category;
    if (parsed.data.requiredPeople !== undefined) {
      updateValues.requiredPeople = parsed.data.requiredPeople;
    }
    if (parsed.data.dueAt !== undefined) {
      updateValues.dueAt = parsed.data.dueAt ? new Date(parsed.data.dueAt) : null;
    }
    if (parsed.data.status !== undefined) {
      updateValues.status = parsed.data.status;
      updateValues.completedAt = parsed.data.status === 'completed' ? new Date() : null;
    }

    await db.update(projects).set(updateValues).where(eq(projects.id, id));
    if (parsed.data.requiredPeople !== undefined && parsed.data.status === undefined) {
      await reconcileProjectCompletion(id, userId);
    }

    const hydrated = await hydrateOneProject(id);
    broadcastUpdate(id);
    return { project: hydrated };
  });

  app.delete('/api/projects/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db.select().from(projects).where(eq(projects.id, id));
    if (!existing) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
    }
    const userId = request.authUser!.userId as string;
    if (existing.creatorId !== userId) {
      return reply
        .code(403)
        .send({ error: 'FORBIDDEN', message: 'Only the project owner can delete this project.' });
    }
    await db.delete(projects).where(eq(projects.id, id));
    broadcastUpdate(id);
    return { deleted: true, id };
  });

  app.post(
    '/api/projects/:id/respond',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = RespondProjectInviteSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }
      const [proj] = await db.select().from(projects).where(eq(projects.id, id));
      if (!proj) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      const userId = request.authUser!.userId as string;
      const userName = request.authUser!.name as string;
      const nextStatus: ProjectMemberStatus = parsed.data.decision === 'join' ? 'joined' : 'declined';
      const now = new Date();

      const [existingMember] = await db
        .select()
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId)));

      if (existingMember) {
        await db
          .update(projectMembers)
          .set({
            status: nextStatus,
            joinedAt: nextStatus === 'joined' ? (existingMember.joinedAt ?? now) : existingMember.joinedAt,
            completedAt: nextStatus === 'declined' ? null : existingMember.completedAt,
          })
          .where(eq(projectMembers.id, existingMember.id));
      } else {
        // Open collaboration: allow workspace members to join directly
        await db.insert(projectMembers).values({
          projectId: id,
          userId,
          role: 'collaborator',
          status: nextStatus,
          joinedAt: nextStatus === 'joined' ? now : null,
        });
      }

      if (proj.creatorId !== userId) {
        await notificationService
          .dispatch({
            userId: proj.creatorId,
            type: nextStatus === 'joined' ? 'project_joined' : 'project_declined',
            title:
              nextStatus === 'joined'
                ? `${userName} joined "${proj.title}"`
                : `${userName} declined "${proj.title}"`,
            body:
              nextStatus === 'joined'
                ? `Collaboration seat filled on "${proj.title}".`
                : `${userName} passed on collaborating for "${proj.title}".`,
            actorId: userId,
            actionRequired: false,
          })
          .catch(() => {});
      }

      await reconcileProjectCompletion(id, userId);
      const hydrated = await hydrateOneProject(id);
      broadcastUpdate(id);
      return { project: hydrated };
    }
  );

  app.post(
    '/api/projects/:id/invite',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = InviteProjectMemberSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }
      const [proj] = await db.select().from(projects).where(eq(projects.id, id));
      if (!proj) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      const actorId = request.authUser!.userId as string;
      const actorName = request.authUser!.name as string;
      const targetUserId = parsed.data.userId;

      const [existing] = await db
        .select()
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, targetUserId)));

      if (existing) {
        if (existing.status === 'declined') {
          await db
            .update(projectMembers)
            .set({ status: 'invited' })
            .where(eq(projectMembers.id, existing.id));
        }
      } else {
        await db.insert(projectMembers).values({
          projectId: id,
          userId: targetUserId,
          role: 'collaborator',
          status: 'invited',
        });
      }

      if (targetUserId !== actorId) {
        await notificationService
          .dispatch({
            userId: targetUserId,
            type: 'project_invite',
            title: `Project invite (${proj.requiredPeople} people needed)`,
            body: `${actorName} invited you to collaborate on "${proj.title}".`,
            actorId,
            actionRequired: true,
          })
          .catch(() => {});
      }

      const hydrated = await hydrateOneProject(id);
      broadcastUpdate(id);
      return { project: hydrated };
    }
  );

  app.post(
    '/api/projects/:id/complete-member',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = ToggleProjectMemberCompleteSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }
      const [proj] = await db.select().from(projects).where(eq(projects.id, id));
      if (!proj) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      const userId = request.authUser!.userId as string;
      const now = new Date();

      const [existing] = await db
        .select()
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId)));

      if (!existing) {
        await db.insert(projectMembers).values({
          projectId: id,
          userId,
          role: 'collaborator',
          status: parsed.data.completed ? 'completed' : 'joined',
          joinedAt: now,
          completedAt: parsed.data.completed ? now : null,
        });
      } else {
        await db
          .update(projectMembers)
          .set({
            status: parsed.data.completed ? 'completed' : 'joined',
            joinedAt: existing.joinedAt ?? now,
            completedAt: parsed.data.completed ? now : null,
          })
          .where(eq(projectMembers.id, existing.id));
      }

      await db.update(projects).set({ updatedAt: now }).where(eq(projects.id, id));
      await reconcileProjectCompletion(id, userId);

      const hydrated = await hydrateOneProject(id);
      broadcastUpdate(id);
      return { project: hydrated };
    }
  );

  app.post(
    '/api/projects/:id/tasks',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = LinkProjectTaskSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }
      const [proj] = await db.select().from(projects).where(eq(projects.id, id));
      if (!proj) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      const [task] = await db.select().from(tasks).where(eq(tasks.id, parsed.data.taskId));
      if (!task) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Task not found.' });
      }
      await db
        .insert(projectTasks)
        .values({
          projectId: id,
          taskId: parsed.data.taskId,
          linkedBy: request.authUser!.userId as string,
        })
        .onConflictDoNothing();

      await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, id));
      const hydrated = await hydrateOneProject(id);
      broadcastUpdate(id);
      return { project: hydrated };
    }
  );

  app.delete(
    '/api/projects/:id/tasks/:taskId',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id, taskId } = request.params as { id: string; taskId: string };
      await db
        .delete(projectTasks)
        .where(and(eq(projectTasks.projectId, id), eq(projectTasks.taskId, taskId)));
      const hydrated = await hydrateOneProject(id);
      if (!hydrated) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      broadcastUpdate(id);
      return { project: hydrated };
    }
  );

  app.post(
    '/api/projects/:id/check-ins',
    { preHandler: authenticateRequest },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = CreateProjectCheckInSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }
      const [proj] = await db.select().from(projects).where(eq(projects.id, id));
      if (!proj) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Project not found.' });
      }
      await db.insert(projectCheckIns).values({
        projectId: id,
        authorId: request.authUser!.userId as string,
        note: parsed.data.note,
      });
      await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, id));
      const hydrated = await hydrateOneProject(id);
      broadcastUpdate(id);
      return reply.code(201).send({ project: hydrated });
    }
  );
}
