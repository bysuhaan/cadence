import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { users } from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import { computeTeamTrackingStatus } from '../tracking/service.js';

const VALID_STEPS = new Set([
  'welcome',
  'appearance',
  'privacy',
  'desktop',
  'extension',
  'verify',
  'tutorial',
  'complete',
]);

const VALID_BROWSERS = new Set(['chrome', 'edge', 'brave']);

export function registerOnboardingRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/onboarding', { preHandler: authenticateRequest }, async (request) => {
    const userId = request.authUser!.userId;
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        displayName: users.displayName,
        username: users.username,
        onboardingStep: users.onboardingStep,
        onboardingCompletedAt: users.onboardingCompletedAt,
        onboardingDismissedAt: users.onboardingDismissedAt,
        onboardingTrackingAckAt: users.onboardingTrackingAckAt,
        onboardingBrowser: users.onboardingBrowser,
        landscapeTheme: users.landscapeTheme,
        landscapeMode: users.landscapeMode,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const [tracking] = await computeTeamTrackingStatus(db, [userId]);
    const configuredServerUrl =
      process.env.PUBLIC_API_URL?.replace(/\/$/, '') ||
      `${request.protocol}://${request.hostname}:${config.API_PORT}`;

    return {
      onboarding: {
        step: row?.onboardingStep ?? 'welcome',
        completedAt: row?.onboardingCompletedAt?.toISOString() ?? null,
        dismissedAt: row?.onboardingDismissedAt?.toISOString() ?? null,
        trackingAckAt: row?.onboardingTrackingAckAt?.toISOString() ?? null,
        browser: row?.onboardingBrowser ?? 'chrome',
        shouldAutoLaunch: !row?.onboardingCompletedAt && !row?.onboardingDismissedAt,
      },
      tracking: tracking ?? null,
      serverUrl: configuredServerUrl,
      appOrigin: config.APP_ORIGIN,
    };
  });

  app.patch('/api/onboarding', { preHandler: authenticateRequest }, async (request, reply) => {
    const userId = request.authUser!.userId;
    const body = (request.body ?? {}) as {
      step?: string;
      browser?: string;
      acknowledgeTracking?: boolean;
      action?: 'progress' | 'finish_later' | 'complete' | 'restart' | 'resume';
    };

    const updates: Partial<typeof users.$inferInsert> = {};
    const now = new Date();

    if (body.step !== undefined) {
      if (!VALID_STEPS.has(body.step)) {
        return reply.code(400).send({ error: 'INVALID_STEP' });
      }
      updates.onboardingStep = body.step;
    }

    if (body.browser !== undefined) {
      if (!VALID_BROWSERS.has(body.browser)) {
        return reply.code(400).send({ error: 'INVALID_BROWSER' });
      }
      updates.onboardingBrowser = body.browser;
    }

    if (body.acknowledgeTracking) {
      updates.onboardingTrackingAckAt = now;
    }

    if (body.action === 'finish_later') {
      updates.onboardingDismissedAt = now;
    } else if (body.action === 'resume') {
      updates.onboardingDismissedAt = null;
    } else if (body.action === 'complete') {
      updates.onboardingCompletedAt = now;
      updates.onboardingDismissedAt = null;
      updates.onboardingStep = 'complete';
    } else if (body.action === 'restart') {
      updates.onboardingCompletedAt = null;
      updates.onboardingDismissedAt = null;
      updates.onboardingStep = body.step && VALID_STEPS.has(body.step) ? body.step : 'welcome';
    }

    if (Object.keys(updates).length === 0) {
      return reply.code(400).send({ error: 'NO_CHANGES' });
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, userId))
      .returning({
        onboardingStep: users.onboardingStep,
        onboardingCompletedAt: users.onboardingCompletedAt,
        onboardingDismissedAt: users.onboardingDismissedAt,
        onboardingTrackingAckAt: users.onboardingTrackingAckAt,
        onboardingBrowser: users.onboardingBrowser,
      });

    return {
      onboarding: {
        step: updated.onboardingStep,
        completedAt: updated.onboardingCompletedAt?.toISOString() ?? null,
        dismissedAt: updated.onboardingDismissedAt?.toISOString() ?? null,
        trackingAckAt: updated.onboardingTrackingAckAt?.toISOString() ?? null,
        browser: updated.onboardingBrowser,
        shouldAutoLaunch: !updated.onboardingCompletedAt && !updated.onboardingDismissedAt,
      },
    };
  });
}
