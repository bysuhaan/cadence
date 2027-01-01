import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, isNull, lte, notInArray } from 'drizzle-orm';
import { CreateSharedFocusSchema, RespondSharedFocusSchema, UpdateSharedFocusTaskSchema, detectMeetingLink } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { idempotencyKeys, notifications as inbox, sharedFocusParticipants as people, sharedFocusSessions as rooms, tasks, users } from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService, NotificationPayload } from '../notifications/service.js';

const lobbyStates = ['waiting', 'ready'];
const openStates = [...lobbyStates, 'countdown', 'active'];
const waitMs = 30 * 60_000;
type Room = typeof rooms.$inferSelect;
type Person = typeof people.$inferSelect;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Action = 'respond' | 'start' | 'join' | 'task' | 'suggest' | 'remind' | 'leave' | 'cancel' | 'complete' | 'snooze' | 'choosing';

class RoomError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function elapsed(start: Date | null, end: Date) {
  return start ? Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000)) : 0;
}

async function finish(tx: Tx, room: Room, end: Date, status: 'completed' | 'cancelled' | 'expired') {
  const members = await tx.select().from(people).where(eq(people.sharedSessionId, room.id));
  const participants = members.map((p) => ({
    userId: p.userId, taskId: p.taskId, customObjective: p.customObjective,
    activeSeconds: elapsed(p.joinedAt, p.leftAt && p.leftAt < end ? p.leftAt : end),
  }));
  for (const participant of participants) {
    await tx.update(people).set({ activeSeconds: participant.activeSeconds }).where(and(eq(people.sharedSessionId, room.id), eq(people.userId, participant.userId)));
  }
  await tx.update(inbox).set({ resolvedAt: end }).where(and(eq(inbox.focusSessionId, room.id), isNull(inbox.resolvedAt)));
  return { status, endedAt: end, cancelledAt: status === 'cancelled' ? end : null,
    summaryJson: { totalDurationSeconds: elapsed(room.startedAt, end), participantCount: members.filter((p) => p.joinedAt && p.joinedAt <= end).length, participants },
  };
}

export function registerFocusTogetherRoutes(app: FastifyInstance, db: Database, hub: RealtimeHub, notifications: NotificationService, authenticateRequest: (req: any, reply: any) => Promise<any>) {
  async function hydrate(id: string, client: Database | Tx = db) {
    const [room] = await client.select().from(rooms).where(eq(rooms.id, id));
    if (!room) return null;
    const rows = await client.select({ person: people, name: users.name, taskTitle: tasks.title }).from(people)
      .innerJoin(users, eq(users.id, people.userId)).leftJoin(tasks, eq(tasks.id, people.taskId)).where(eq(people.sharedSessionId, id));
    const meeting = detectMeetingLink(room.meetingUrl ?? room.message ?? room.objective);
    return { ...room, meetingActionLabel: meeting?.actionLabel, meetingProviderLabel: meeting?.providerLabel,
      participants: rows.sort((a, b) => Number(b.person.userId === room.hostUserId) - Number(a.person.userId === room.hostUserId) || a.name.localeCompare(b.name))
        .map(({ person, name, taskTitle }) => ({
          ...person, name, taskTitle, connected: Boolean(hub.io.sockets.adapter.rooms.get('user:' + person.userId)?.size)
            || Boolean(person.respondedAt && Date.now() - person.respondedAt.getTime() < 10_000),
        })),
    };
  }

  type Hydrated = NonNullable<Awaited<ReturnType<typeof hydrate>>>;
  function publish(session: Hydrated) {
    for (const person of session.participants) hub.emitUser(person.userId, 'focus_together:updated', { session });
  }

  function due(room: Room, now: Date) {
    if (lobbyStates.includes(room.status)) return now.getTime() >= room.createdAt.getTime() + waitMs;
    if (!room.startedAt) return false;
    return (room.status === 'countdown' && room.startedAt <= now)
      || (room.status === 'active' && Boolean(room.durationMinutes && room.startedAt.getTime() + room.durationMinutes * 60_000 <= now.getTime()));
  }

  async function advance(id: string) {
    const changed = await db.transaction(async (tx) => {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, id)).for('update');
      const now = new Date();
      if (!room || !openStates.includes(room.status) || !due(room, now)) return null;
      const end = room.startedAt && room.durationMinutes ? new Date(room.startedAt.getTime() + room.durationMinutes * 60_000) : null;
      const patch = lobbyStates.includes(room.status)
        ? await finish(tx, room, new Date(room.createdAt.getTime() + waitMs), 'expired')
        : end && end <= now ? await finish(tx, room, end, 'completed') : { status: 'active' };
      await tx.update(rooms).set({ ...patch, revision: room.revision + 1 }).where(eq(rooms.id, id));
      return hydrate(id, tx);
    });
    if (changed) publish(changed);
  }

  let ticking = false;
  const interval = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const candidates = await db.select().from(rooms).where(inArray(rooms.status, openStates));
      const now = new Date();
      await Promise.all(candidates.filter((room) => due(room, now)).map((room) => advance(room.id)));
      const reminders = await db.select({ person: people, title: rooms.title, hostUserId: rooms.hostUserId })
        .from(people).innerJoin(rooms, eq(rooms.id, people.sharedSessionId))
        .where(and(lte(people.remindMeAt, now), eq(people.inviteStatus, 'invited'), inArray(rooms.status, openStates)));
      for (const { person, title, hostUserId } of reminders) {
        const [claimed] = await db.update(people).set({ remindMeAt: null }).where(and(eq(people.id, person.id),
          eq(people.inviteStatus, 'invited'), eq(people.remindMeAt, person.remindMeAt!))).returning({ id: people.id });
        if (claimed) await notify({
          userId: person.userId, actorId: hostUserId, focusSessionId: person.sharedSessionId,
          type: 'shared_focus_reminder', title: 'Your Focus Together invitation is still open', body: title,
          dedupeKey: 'focus_snooze:' + person.id + ':' + person.remindMeAt!.toISOString(),
        });
      }
    } catch (error) { app.log.error(error, 'Focus Together clock'); }
    finally { ticking = false; }
  }, 1000);
  interval.unref();
  app.addHook('onClose', async () => clearInterval(interval));

  async function validateTask(tx: Tx, taskId: string | null | undefined, userId: string) {
    if (!taskId) return;
    const [task] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.assigneeId, userId),
      isNull(tasks.deletedAt), notInArray(tasks.status, ['done', 'pending_signoff'])));
    if (!task) throw new RoomError(400, 'Choose one of your open tasks.');
  }

  async function notify(payload: NotificationPayload) {
    try { await notifications.dispatch({ ...payload, sendEmail: false }); }
    catch (error) { app.log.error(error, 'Focus Together notification'); }
  }

  const auth = { preHandler: authenticateRequest };
  app.get('/api/focus-together', auth, async (request) => {
    const all = await db.select({ room: rooms }).from(rooms).innerJoin(people, eq(rooms.id, people.sharedSessionId))
      .where(eq(people.userId, request.authUser!.userId)).orderBy(desc(rooms.createdAt));
    const now = new Date();
    const current = all.filter(({ room }) => openStates.includes(room.status));
    await Promise.all(current.filter(({ room }) => due(room, now)).map(({ room }) => advance(room.id)));
    const ids = [...new Set([...current, ...all.slice(0, 15)].map(({ room }) => room.id))];
    return { sessions: (await Promise.all(ids.map((id) => hydrate(id)))).filter(Boolean), serverTime: new Date() };
  });

  app.post('/api/focus-together', auth, async (request, reply) => {
    const parsed = CreateSharedFocusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid invitation.', issues: parsed.error.issues });
    const { userId, name } = request.authUser!;
    const data = parsed.data;
    const invited = [...new Set(data.invitedUserIds)].filter((id) => id !== userId);
    if (!invited.length) return reply.code(400).send({ error: 'Select at least one teammate.' });
    if (data.meetingUrl && !/^https?:\/\//i.test(data.meetingUrl)) return reply.code(400).send({ error: 'Enter an HTTP or HTTPS meeting link.' });
    try {
      const result = await db.transaction(async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
        if (data.idempotencyKey) {
          const [key] = await tx.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.key, data.idempotencyKey), eq(idempotencyKeys.userId, userId)));
          const prior = key?.responseJson as { sessionId?: string; session?: { id: string } } | undefined;
          const priorId = prior?.sessionId ?? prior?.session?.id;
          if (priorId) return { id: priorId, created: false };
        }
        const [existing] = await tx.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.hostUserId, userId), inArray(rooms.status, openStates)));
        if (existing) return { id: existing.id, created: false };
        const recipients = await tx.select({ id: users.id }).from(users).where(inArray(users.id, invited));
        if (recipients.length !== invited.length) throw new RoomError(400, 'An invited teammate is unavailable.');
        await validateTask(tx, data.hostTaskId, userId);
        const [selected] = data.hostTaskId ? await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, data.hostTaskId)) : [];
        const [room] = await tx.insert(rooms).values({
          hostUserId: userId, title: data.title || data.objective?.slice(0, 120) || selected?.title.slice(0, 120) || 'Focus Together',
          objective: data.objective, meetingUrl: data.meetingUrl ?? detectMeetingLink(data.message)?.url, message: data.message,
          isCustomObjective: data.isCustomObjective, durationMinutes: data.durationMinutes, status: 'waiting',
        }).returning();
        await tx.insert(people).values([
          { sharedSessionId: room.id, userId, inviteStatus: 'accepted', taskId: data.hostTaskId, customObjective: data.objective, respondedAt: new Date() },
          ...invited.map((id) => ({ sharedSessionId: room.id, userId: id })),
        ]);
        if (data.idempotencyKey) await tx.insert(idempotencyKeys).values({ userId, key: data.idempotencyKey, responseJson: { sessionId: room.id } }).onConflictDoNothing();
        return { id: room.id, created: true };
      });
      const session = await hydrate(result.id);
      if (result.created && session) {
        publish(session);
        await Promise.all(invited.map((recipient) => notify({
          userId: recipient, type: 'shared_focus_invite', title: name + ' invited you to Focus Together',
          body: session.title + ' · ' + (session.durationMinutes ? session.durationMinutes + ' min' : 'Open-ended'),
          actorId: userId, focusSessionId: session.id, actionRequired: true, dedupeKey: 'focus_invite:' + session.id + ':' + recipient,
        })));
      }
      return reply.code(result.created ? 201 : 200).send({ session, serverTime: new Date() });
    } catch (error) {
      if (error instanceof RoomError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });

  const memberRoute = { ...auth, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } } };
  const actions: Action[] = ['respond', 'start', 'join', 'task', 'suggest', 'remind', 'leave', 'cancel', 'complete', 'snooze', 'choosing'];
  for (const action of actions) app.post('/api/focus-together/:id/' + action, memberRoute, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, name } = request.authUser!;
    const body = (request.body ?? {}) as { userId?: string; readyCount?: number; active?: boolean };
    await advance(id);
    try {
      const result = await db.transaction(async (tx) => {
        const [room] = await tx.select().from(rooms).where(eq(rooms.id, id)).for('update');
        if (!room) throw new RoomError(404, 'Session not found.');
        const members = await tx.select().from(people).where(eq(people.sharedSessionId, id));
        const self = members.find((member) => member.userId === userId);
        if (!self) throw new RoomError(403, 'This invitation belongs to another account.');
        const host = userId === room.hostUserId;
        if (['start', 'remind', 'cancel', 'complete'].includes(action) && !host) throw new RoomError(403, 'Only the host can do this.');
        if (!openStates.includes(room.status)) throw new RoomError(409, 'This Focus Together session has closed.');
        const lobby = lobbyStates.includes(room.status);
        const now = new Date();
        let patch: Partial<Room> = {};
        let notice: NotificationPayload | undefined;
        const unchanged = () => ({ session: null, changed: false, notice: undefined });
        const update = async (person: Person, values: Partial<Person>) => {
          await tx.update(people).set(values).where(eq(people.id, person.id));
          Object.assign(person, values);
        };
        if (action === 'respond' || action === 'join') {
          const parsed = RespondSharedFocusSchema.safeParse(action === 'join' ? { ...body, decision: 'accept' } : body);
          if (!parsed.success) throw new RoomError(400, 'Check your invitation response.');
          const accept = parsed.data.decision === 'accept';
          if (self.inviteStatus !== 'invited') return unchanged();
          if ((action === 'join' && lobby) || (action === 'respond' && accept && !lobby)) throw new RoomError(409, 'Use Join ongoing session to take part.');
          await validateTask(tx, parsed.data.taskId, userId);
          await update(self, { inviteStatus: accept ? 'accepted' : 'declined', respondedAt: now, remindMeAt: null, choosingUntil: null,
            taskId: accept ? parsed.data.taskId ?? self.taskId : null,
            customObjective: accept ? parsed.data.customObjective ?? self.customObjective : null,
            joinedAt: accept && !lobby && room.startedAt ? new Date(Math.max(now.getTime(), room.startedAt.getTime())) : null,
          });
          await tx.update(inbox).set({ resolvedAt: now }).where(and(eq(inbox.focusSessionId, id), eq(inbox.userId, userId), eq(inbox.type, 'shared_focus_invite')));
          if (lobby) {
            patch.status = members.every((person) => person.inviteStatus === 'accepted') ? 'ready' : 'waiting';
            if (patch.status === 'ready' && room.status !== 'ready') notice = {
              userId: room.hostUserId, type: 'shared_focus_ready', title: 'Everyone’s ready', body: room.title,
              actorId: userId, focusSessionId: id, dedupeKey: 'focus_ready:' + id,
            };
          }
        } else if (action === 'start') {
          if (!lobby) return unchanged();
          const ready = members.filter((member) => member.inviteStatus === 'accepted');
          if (ready.length < 2) throw new RoomError(409, 'Wait for at least one teammate to be ready.');
          if (body.readyCount !== undefined && body.readyCount !== ready.length) throw new RoomError(409, 'Readiness changed. Check the room and try again.');
          const start = new Date(now.getTime() + 3000);
          patch = { status: 'countdown', countdownStartedAt: now, startedAt: start };
          for (const person of ready) await update(person, { joinedAt: start, choosingUntil: null });
          await tx.update(inbox).set({ resolvedAt: now }).where(and(eq(inbox.focusSessionId, id), eq(inbox.type, 'shared_focus_suggestion')));
        } else if (action === 'task') {
          if (!['accepted', 'invited'].includes(self.inviteStatus)) throw new RoomError(409, 'You are no longer in the session.');
          const parsed = UpdateSharedFocusTaskSchema.safeParse(body);
          if (!parsed.success) throw new RoomError(400, 'Choose a valid task.');
          await validateTask(tx, parsed.data.taskId, userId);
          await update(self, { taskId: parsed.data.taskId, customObjective: parsed.data.customObjective ?? null });
        } else if (action === 'snooze') {
          if (self.inviteStatus !== 'invited') throw new RoomError(409, 'This invitation was already answered.');
          await update(self, { remindMeAt: new Date(now.getTime() + 5 * 60_000) });
        } else if (action === 'choosing') {
          if (!lobby || self.inviteStatus !== 'invited') return unchanged();
          if (body.active && self.choosingUntil && self.choosingUntil > now) return unchanged();
          await update(self, { choosingUntil: body.active ? new Date(now.getTime() + 20_000) : null });
        } else if (action === 'suggest' || action === 'remind') {
          if (!lobby) throw new RoomError(409, 'The waiting room has closed.');
          const person = action === 'suggest' ? self : members.find((member) => member.userId === body.userId && member.inviteStatus === 'invited');
          const field = action === 'suggest' ? 'suggestedAt' : 'remindedAt';
          if (!person || (action === 'suggest' && (host || self.inviteStatus !== 'accepted'))) throw new RoomError(403, 'This action is unavailable.');
          if (person[field] && now.getTime() - person[field]!.getTime() < 60_000) throw new RoomError(429, 'Wait one minute before sending another nudge.');
          await update(person, { [field]: now });
          notice = { userId: action === 'suggest' ? room.hostUserId : person.userId,
            type: action === 'suggest' ? 'shared_focus_suggestion' : 'shared_focus_reminder',
            title: action === 'suggest' ? name + ' wants to start now.' : name + ' is waiting in Focus Together',
            body: room.title, actorId: userId, focusSessionId: id, actionRequired: action === 'suggest',
          };
        } else if (action === 'leave') {
          if (host) throw new RoomError(403, 'Use Cancel session or Finish session as the host.');
          if (self.inviteStatus === 'left') return unchanged();
          await update(self, { inviteStatus: 'left', leftAt: now, activeSeconds: elapsed(self.joinedAt, now) });
          if (lobby) patch.status = 'waiting';
        } else {
          if (action === 'complete' && room.status !== 'active') throw new RoomError(409, 'The shared timer has not started.');
          patch = await finish(tx, room, now, action === 'cancel' ? 'cancelled' : 'completed');
        }
        await tx.update(rooms).set({ ...patch, revision: room.revision + 1 }).where(eq(rooms.id, id));
        return { session: await hydrate(id, tx), changed: true, notice };
      });
      const session = result.session ?? await hydrate(id);
      if (session && result.changed) publish(session);
      if (result.notice) await notify(result.notice);
      return { session, serverTime: new Date() };
    } catch (error) {
      if (error instanceof RoomError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });
}

