import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { sql } from 'drizzle-orm';
import type { AppConfig } from './config.js';
import { createDb } from './db/index.js';
import { ensureSchema } from './db/migrate.js';
import { ensureDefaultCategoriesAndTemplates, ensureDefaultFocusRules } from './db/seed.js';
import { buildAuthHelpers } from './plugins/auth.js';
import { createRealtimeHub } from './plugins/socket.js';
import { createNotificationService } from './modules/notifications/service.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerTaskRoutes } from './modules/tasks/routes.js';
import { registerTaskWorkspaceRoutes } from './modules/tasks/workspaceRoutes.js';
import { registerRescheduleRoutes } from './modules/reschedules/routes.js';
import { registerTelemetryRoutes } from './modules/telemetry/routes.js';
import { registerReportRoutes } from './modules/reports/routes.js';
import { registerNudgeRoutes } from './modules/nudges/routes.js';
import { registerLeaderboardRoutes } from './modules/leaderboard/routes.js';
import { registerBlockerRoutes } from './modules/blockers/routes.js';
import { registerPlanningRoutes } from './modules/planning/routes.js';
import { registerTimelineRoutes } from './modules/timeline/routes.js';
import { registerFocusTogetherRoutes } from './modules/focusTogether/routes.js';
import { registerAnalyticsRoutes } from './modules/analytics/routes.js';
import { registerDownloadRoutes } from './modules/downloads/routes.js';
import { registerTrackingRoutes } from './modules/tracking/routes.js';
import { registerOnboardingRoutes } from './modules/onboarding/routes.js';
import { registerFileHubRoutes } from './modules/fileHub/routes.js';
import { registerMarketplaceRoutes } from './modules/marketplace/routes.js';
import { registerUpdateRoutes } from './modules/updates/routes.js';
import { registerPinnedRoutes } from './modules/pins/routes.js';
import { registerProjectRoutes } from './modules/projects/routes.js';
import { createSchedulerJobs } from './jobs/scheduler.js';
import { ensureUploadDir } from './lib/storage.js';

export async function createApp(config: AppConfig) {
  const { db, pool } = createDb(config.DATABASE_URL);
  await ensureSchema(pool);
  await ensureDefaultFocusRules(db);
  await ensureDefaultCategoriesAndTemplates(db);
  await ensureUploadDir(config.UPLOAD_DIR);

  const app = Fastify({
    logger: config.NODE_ENV !== 'test',
    trustProxy: false,
  });

  await app.register(cors, {
    origin: config.APP_ORIGIN,
    credentials: true,
  });
  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: Math.max(config.MAX_UPLOAD_MB, config.MAX_MARKETPLACE_FILE_MB) * 1024 * 1024,
      files: 20,
    },
  });

  const hub = createRealtimeHub(app.server, config.APP_ORIGIN, config.JWT_SECRET);
  const { authenticateRequest } = buildAuthHelpers(db, config.JWT_SECRET);
  const notificationService = createNotificationService(db, config, hub);
  const scheduler = createSchedulerJobs(db, config, hub, notificationService);

  app.get('/health', async (_request, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return {
        status: 'ok',
        db: 'connected',
        serverTime: new Date().toISOString(),
      };
    } catch {
      return reply.code(503).send({ status: 'error', db: 'disconnected' });
    }
  });

  registerAuthRoutes(app, db, config, hub, authenticateRequest);
  registerNotificationRoutes(app, db, config, notificationService, authenticateRequest);
  registerTaskRoutes(app, db, config, hub, notificationService, authenticateRequest);
  registerTaskWorkspaceRoutes(app, db, config, hub, notificationService, authenticateRequest);
  registerRescheduleRoutes(app, db, hub, notificationService, authenticateRequest);
  registerTelemetryRoutes(app, db, hub, authenticateRequest);
  registerReportRoutes(app, db, config, hub, notificationService, authenticateRequest);
  registerNudgeRoutes(app, db, hub, notificationService, authenticateRequest);
  registerLeaderboardRoutes(app, db, authenticateRequest);
  registerBlockerRoutes(app, db, hub, notificationService, authenticateRequest);
  registerPlanningRoutes(app, db, hub, authenticateRequest);
  registerTimelineRoutes(app, db, authenticateRequest);
  registerFocusTogetherRoutes(app, db, hub, notificationService, authenticateRequest);
  registerUpdateRoutes(app, db, hub, notificationService, authenticateRequest);
  registerPinnedRoutes(app, db, hub, notificationService, authenticateRequest);
  registerProjectRoutes(app, db, hub, notificationService, authenticateRequest);
  registerAnalyticsRoutes(app, db, authenticateRequest);
  registerTrackingRoutes(app, db, hub, notificationService, authenticateRequest);
  registerOnboardingRoutes(app, db, config, authenticateRequest);
  registerFileHubRoutes(app, db, config, hub, notificationService, authenticateRequest);
  registerMarketplaceRoutes(app, db, config, hub, notificationService, authenticateRequest);
  registerDownloadRoutes(app);

  return {
    app,
    db,
    pool,
    hub,
    scheduler,
    notificationService,
    async close() {
      await hub.close();
      await app.close();
      await pool.end();
    },
  };
}
