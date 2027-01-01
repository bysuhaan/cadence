import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { PushSubscriptionSchema } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { notifications, pushSubscriptions } from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { NotificationService } from './service.js';

export function registerNotificationRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/notifications/vapid-public-key', { preHandler: authenticateRequest }, async () => {
    return { publicKey: config.VAPID_PUBLIC_KEY || null };
  });

  app.get('/api/notifications/inbox', { preHandler: authenticateRequest }, async (request) => {
    const items = await notificationService.getInbox(request.authUser!.userId);
    return { items };
  });

  app.post('/api/notifications/:id/read', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [updated] = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, request.authUser!.userId)))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { notification: updated };
  });

  app.post('/api/notifications/read-all', { preHandler: authenticateRequest }, async (request) => {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(eq(notifications.userId, request.authUser!.userId));
    return { ok: true };
  });

  app.post('/api/notifications/push-subscribe', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = PushSubscriptionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const { endpoint, keys } = parsed.data;
    await db
      .insert(pushSubscriptions)
      .values({
        userId: request.authUser!.userId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { userId: request.authUser!.userId, p256dh: keys.p256dh, auth: keys.auth },
      });
    return { ok: true };
  });
}
