import webpush from 'web-push';
import nodemailer from 'nodemailer';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import {
  notificationLogs,
  notifications,
  pushSubscriptions,
  users,
  userCapacities,
} from '../../db/schema.js';
import { getLocalClock, isQuietTime } from '../../lib/localTime.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';

export interface NotificationPayload {
  userId: string;
  type: string;
  title: string;
  body: string;
  taskId?: string | null;
  reportId?: string | null;
  rescheduleId?: string | null;
  focusSessionId?: string | null;
  actorId?: string | null;
  actionRequired?: boolean;
  dedupeKey?: string;
  sendEmail?: boolean;
  scheduledAt?: Date;
}

export function createNotificationService(
  db: Database,
  config: AppConfig,
  hub: RealtimeHub
) {
  const vapidReady = Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
  if (vapidReady) {
    webpush.setVapidDetails(
      config.VAPID_SUBJECT,
      config.VAPID_PUBLIC_KEY,
      config.VAPID_PRIVATE_KEY
    );
  }

  const transporter = config.SMTP_HOST
    ? nodemailer.createTransport({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_SECURE,
        auth: config.SMTP_USER
          ? { user: config.SMTP_USER, pass: config.SMTP_PASS }
          : undefined,
      })
    : null;

  async function tryClaimDedupe(userId: string, dedupeKey: string, channel: string): Promise<boolean> {
    const inserted = await db
      .insert(notificationLogs)
      .values({ userId, dedupeKey, channel })
      .onConflictDoNothing({ target: notificationLogs.dedupeKey })
      .returning({ id: notificationLogs.id });
    return inserted.length > 0;
  }

  async function dispatch(payload: NotificationPayload): Promise<{ created: boolean; id?: string; quiet?: boolean }> {
    if (payload.dedupeKey) {
      const claimed = await tryClaimDedupe(payload.userId, payload.dedupeKey, 'inbox');
      if (!claimed) return { created: false };
    }

    const [row] = await db
      .insert(notifications)
      .values({
        userId: payload.userId,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        taskId: payload.taskId ?? null,
        reportId: payload.reportId ?? null,
        rescheduleId: payload.rescheduleId ?? null,
        focusSessionId: payload.focusSessionId ?? null,
        actorId: payload.actorId ?? null,
        actionRequired: Boolean(payload.actionRequired),
      })
      .returning();

    const [recipient] = await db.select({
      timezone: users.timezone,
      quietStart: userCapacities.quietHoursStart,
      quietEnd: userCapacities.quietHoursEnd,
    }).from(users).leftJoin(userCapacities, eq(userCapacities.userId, users.id)).where(eq(users.id, payload.userId));
    const now = payload.scheduledAt ?? new Date();
    const quiet = recipient && isQuietTime(getLocalClock(now, recipient.timezone).minutes, recipient.quietStart, recipient.quietEnd);
    hub.emitUser(payload.userId, 'notification:new', { notification: row, quiet: Boolean(quiet) });

    // Keep the inbox entry available while suppressing interruptions during quiet hours.
    if (quiet) return { created: true, id: row.id, quiet: true };

    // Fire-and-forget Web Push + Email (errors logged, never break API mutations)
    void sendExternalChannels(row.id, payload).catch((err) => {
      console.error('[notifications] external delivery error:', err);
    });

    return { created: true, id: row.id };
  }

  async function dispatchToMany(userIds: string[], base: Omit<NotificationPayload, 'userId' | 'dedupeKey'> & { dedupePrefix?: string }) {
    for (const uid of userIds) {
      await dispatch({
        ...base,
        userId: uid,
        dedupeKey: base.dedupePrefix ? `${base.dedupePrefix}:${uid}` : undefined,
      });
    }
  }

  async function sendExternalChannels(_notificationId: string, payload: NotificationPayload) {
    if (vapidReady) {
      const subs = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, payload.userId));

      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            JSON.stringify({
              title: payload.title,
              body: payload.body,
              type: payload.type,
              taskId: payload.taskId,
              reportId: payload.reportId,
            })
          );
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          } else {
            console.error("[notifications] push delivery failed", status ?? "unknown status");
          }
        }
      }
    }

    if (payload.sendEmail !== false && transporter) {
      const [user] = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, payload.userId))
        .limit(1);
      if (user) {
        await transporter.sendMail({
          from: config.SMTP_FROM,
          to: user.email,
          subject: payload.title,
          text: `Hi ${user.name},\n\n${payload.body}\n`,
        });
      }
    }
  }

  async function resolveActionNotifications(filter: {
    taskId?: string;
    rescheduleId?: string;
    types?: string[];
  }) {
    const conditions = [isNull(notifications.resolvedAt)];
    if (filter.taskId) conditions.push(eq(notifications.taskId, filter.taskId));
    if (filter.rescheduleId) conditions.push(eq(notifications.rescheduleId, filter.rescheduleId));
    if (filter.types && filter.types.length > 0) {
      conditions.push(inArray(notifications.type, filter.types));
    }

    await db
      .update(notifications)
      .set({ resolvedAt: new Date(), readAt: new Date() })
      .where(and(...conditions));
  }

  async function clearTaskAlertDedupe(taskId: string) {
    // Allow fresh 2h-left / 1h-overdue warnings after a due date is extended
    const existing = await db
      .select({ id: notificationLogs.id, dedupeKey: notificationLogs.dedupeKey })
      .from(notificationLogs)
      .where(eq(notificationLogs.channel, 'inbox'));
    const toDelete = existing
      .filter((r) => r.dedupeKey.includes(`:${taskId}:`))
      .map((r) => r.id);
    if (toDelete.length > 0) {
      await db.delete(notificationLogs).where(inArray(notificationLogs.id, toDelete));
    }
  }

  async function getInbox(userId: string) {
    return db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
  }

  return {
    dispatch,
    dispatchToMany,
    resolveActionNotifications,
    clearTaskAlertDedupe,
    getInbox,
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
