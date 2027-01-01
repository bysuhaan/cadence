import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { companionDevices, trackingReminders, users } from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import { broadcastTrackingStatus, computeTeamTrackingStatus } from './service.js';

const REMINDER_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes

export function registerTrackingRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  // Public-to-workspace summarized companion tracking statuses (zero tokens/codes/deviceIds)
  app.get('/api/tracking/team-status', { preHandler: authenticateRequest }, async () => {
    const statuses = await computeTeamTrackingStatus(db);
    return {
      serverTime: new Date().toISOString(),
      statuses,
    };
  });

  // Real live connection check (login, startup, wake, reconnect, manual Test all connections)
  // NEVER activates foreground app, browser domain, or input activity tracking.
  app.post('/api/tracking/check', { preHandler: authenticateRequest }, async (request) => {
    const userId = request.authUser!.userId;
    const body = (request.body ?? {}) as { clientDeviceId?: string };

    const teamStatuses = await broadcastTrackingStatus(db, hub, userId);
    const mine = teamStatuses[0] ?? null;

    // Detect account-specific device ownership mismatch if client reports a known deviceId
    let deviceOwnershipMismatch = false;
    if (body.clientDeviceId && /^[0-9a-f-]{36}$/i.test(body.clientDeviceId)) {
      const [dev] = await db
        .select({ userId: companionDevices.userId, revokedAt: companionDevices.revokedAt })
        .from(companionDevices)
        .where(eq(companionDevices.id, body.clientDeviceId))
        .limit(1);
      if (dev && !dev.revokedAt && dev.userId !== userId) {
        deviceOwnershipMismatch = true;
      }
    }

    const desktopOk = mine?.desktop.state === 'connected';
    const extensionOk = mine?.extension.state === 'connected';
    const allHealthy = Boolean(desktopOk && extensionOk && !deviceOwnershipMismatch);

    return {
      checkedAt: new Date().toISOString(),
      backend: 'connected' as const,
      deviceAuthValid: !deviceOwnershipMismatch,
      deviceOwnershipMismatch,
      desktop: mine?.desktop ?? { state: 'never_paired', lastSeenAt: null },
      extension: mine?.extension ?? { state: 'never_paired', lastSeenAt: null },
      overall: mine?.overall ?? 'unavailable',
      connectedCount: mine?.connectedCount ?? 0,
      allHealthy,
      summary: mine,
    };
  });

  // One-click teammate setup reminder with server-side cooldown & duplicate prevention
  app.post('/api/tracking/reminders', { preHandler: authenticateRequest }, async (request, reply) => {
    const senderId = request.authUser!.userId;
    const senderName = request.authUser!.name;
    const body = (request.body ?? {}) as { recipientId?: string; message?: string };

    const recipientId = typeof body.recipientId === 'string' ? body.recipientId.trim() : '';
    if (!recipientId || !/^[0-9a-f-]{36}$/i.test(recipientId)) {
      return reply.code(400).send({ error: 'RECIPIENT_REQUIRED' });
    }
    if (recipientId === senderId) {
      return reply.code(400).send({ error: 'CANNOT_REMIND_SELF' });
    }

    const [recipient] = await db
      .select({ id: users.id, name: users.name, displayName: users.displayName, isArchived: users.isArchived })
      .from(users)
      .where(eq(users.id, recipientId))
      .limit(1);
    if (!recipient || recipient.isArchived) {
      return reply.code(404).send({ error: 'RECIPIENT_NOT_FOUND' });
    }

    // Check cooldown (15 min per sender -> recipient)
    const cutoff = new Date(Date.now() - REMINDER_COOLDOWN_MS);
    const [recent] = await db
      .select()
      .from(trackingReminders)
      .where(
        and(
          eq(trackingReminders.senderId, senderId),
          eq(trackingReminders.recipientId, recipientId),
          gt(trackingReminders.sentAt, cutoff)
        )
      )
      .orderBy(desc(trackingReminders.sentAt))
      .limit(1);

    if (recent) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((recent.sentAt.getTime() + REMINDER_COOLDOWN_MS - Date.now()) / 1000)
      );
      return reply.code(429).send({
        error: 'REMINDER_COOLDOWN',
        message: `You already sent a reminder recently. Try again in ${Math.ceil(retryAfterSec / 60)} min.`,
        retryAfterSec,
      });
    }

    // Check current recipient tracking status (don't spam if already both connected)
    const [targetStatus] = await computeTeamTrackingStatus(db, [recipientId]);
    if (targetStatus?.overall === 'both_connected') {
      return reply.code(409).send({
        error: 'ALREADY_CONNECTED',
        message: `${recipient.displayName || recipient.name} already has both companions connected.`,
      });
    }

    const missingText =
      targetStatus?.missing.length === 1
        ? targetStatus.missing[0] === 'desktop'
          ? 'Please connect your Windows Focus Island.'
          : 'Please connect your Chromium extension.'
        : 'Please connect your Windows Focus Island and Chromium extension.';

    const note = body.message?.trim() || `${senderName} has requested that you connect your tracking companions. ${missingText}`;

    const [created] = await db
      .insert(trackingReminders)
      .values({ senderId, recipientId, message: note.slice(0, 280) })
      .returning();

    await notificationService.dispatch({
      userId: recipientId,
      type: 'tracking_setup_reminder',
      title: `${senderName} has requested that you connect your tracking companions.`,
      body: missingText,
      actorId: senderId,
      actionRequired: true,
      dedupeKey: `tracking_reminder:${senderId}:${recipientId}:${Math.floor(Date.now() / REMINDER_COOLDOWN_MS)}`,
    });

    hub.emitUser(recipientId, 'tracking:reminder_received', {
      reminderId: created.id,
      senderId,
      senderName,
      message: note,
      missing: targetStatus?.missing ?? ['desktop', 'extension'],
      sentAt: created.sentAt.toISOString(),
    });

    return reply.code(201).send({
      ok: true,
      reminderId: created.id,
      cooldownSeconds: REMINDER_COOLDOWN_MS / 1000,
    });
  });

  // Periodic lightweight background transition check (every 30s) so teammates see
  // connected -> reconnecting -> disconnected transitions automatically without polling!
  let lastDigest = '';
  const timer = setInterval(() => {
    void computeTeamTrackingStatus(db)
      .then((statuses) => {
        const digest = statuses
          .map((s) => `${s.userId}:${s.overall}:${s.desktop.state}:${s.extension.state}`)
          .sort()
          .join('|');
        if (digest && digest !== lastDigest) {
          lastDigest = digest;
          hub.emitWorkspace('tracking:status_changed', {
            statuses,
            serverTime: new Date().toISOString(),
          });
        }
      })
      .catch(() => {});
  }, 30_000);
  timer.unref?.();
}
