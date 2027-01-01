import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  EXTENSION_HEARTBEAT_CONNECTED_SEC,
  FocusRuleSchema,
  TaskWorkOverrideSchema,
  TelemetryBatchSchema,
  classifyInterval,
  computeCompanionIntegrity,
  computeSessionFocusMetrics,
  getBrowserFamily,
  normalizeApplication,
  normalizeDomain,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  activityBuckets,
  companionDevices,
  focusRules,
  tasks,
  taskSessions,
  taskWorkOverrides,
} from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';

export function registerTelemetryRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  interface CachedExtSnapshot {
    browserFamily: string;
    activeDomain: string | null;
    audibleDomain: string | null;
    browserHasFocus: boolean;
    updatedAtMs: number;
  }

  const sourceWatermarks = new Map<string, number>();
  const trayHeartbeatAt = new Map<string, number>();
  // Keyed per user AND browser family so an Edge extension NEVER contaminates Brave/Chrome foreground intervals!
  const recentExtByUserBrowser = new Map<string, Map<string, CachedExtSnapshot>>();

  function getUserExtMap(userId: string): Map<string, CachedExtSnapshot> {
    let map = recentExtByUserBrowser.get(userId);
    if (!map) {
      map = new Map();
      recentExtByUserBrowser.set(userId, map);
    }
    return map;
  }

  function latestExtUpdatedAtMs(userId: string): number {
    const map = recentExtByUserBrowser.get(userId);
    if (!map) return 0;
    let max = 0;
    for (const snap of map.values()) {
      if (snap.updatedAtMs > max) max = snap.updatedAtMs;
    }
    return max;
  }

  app.post('/api/telemetry/batch', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = TelemetryBatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const userId = request.authUser!.userId;
    const { sessionId, source, intervals } = parsed.data;

    const [session] = await db
      .select()
      .from(taskSessions)
      .where(
        and(
          eq(taskSessions.id, sessionId),
          eq(taskSessions.userId, userId),
          eq(taskSessions.isActive, true)
        )
      )
      .limit(1);

    if (!session) {
      return reply.code(404).send({ error: 'ACTIVE_SESSION_NOT_FOUND' });
    }

    const [rules, overrides, userDevices] = await Promise.all([
      db.select().from(focusRules).orderBy(desc(focusRules.createdAt)),
      db.select().from(taskWorkOverrides).where(eq(taskWorkOverrides.taskId, session.taskId)),
      db
        .select({
          deviceType: companionDevices.deviceType,
          lastSeenAt: companionDevices.lastSeenAt,
        })
        .from(companionDevices)
        .where(and(eq(companionDevices.userId, userId), isNull(companionDevices.revokedAt))),
    ]);

    const typedRules = rules.map((r) => ({
      pattern: r.pattern,
      matchType: r.matchType as 'domain' | 'app',
      category: r.category as 'productive' | 'neutral' | 'distracting',
    }));

    const nowMs = Date.now();
    const maxFutureSkewMs = 60_000;
    const maxPastSkewMs = 15 * 60_000;

    // Monotonic non-overlapping deduplication per (session, source), seeded from DB on restart
    const sourceKey = `${session.id}:${source}`;
    if (!sourceWatermarks.has(sourceKey)) {
      const [maxRow] = await db
        .select({ maxEnded: sql<Date | null>`MAX(${activityBuckets.endedAt})` })
        .from(activityBuckets)
        .where(eq(activityBuckets.sessionId, session.id));
      sourceWatermarks.set(
        sourceKey,
        maxRow?.maxEnded ? new Date(maxRow.maxEnded).getTime() : 0
      );
    }

    let sourceWatermark = sourceWatermarks.get(sourceKey) ?? 0;
    const recentTrayAt = trayHeartbeatAt.get(session.id) ?? 0;
    const trayActive = source === 'extension' && nowMs - recentTrayAt <= 35_000;

    if (source === 'tray') {
      trayHeartbeatAt.set(session.id, nowMs);
    }

    const extDevices = userDevices.filter((d) => d.deviceType === 'extension');
    const latestExtDeviceSeenMs = extDevices.reduce(
      (max, d) => Math.max(max, d.lastSeenAt ? d.lastSeenAt.getTime() : 0),
      0
    );

    let addFocused = 0;
    let addNeutral = 0;
    let addDistracted = 0;
    let addIdle = 0;
    let addUnverified = 0;
    let latestActiveInputAt = session.lastActiveInputAt;
    let lastClassified: {
      appName: string;
      domain: string | null;
      verdict: string;
      isBackgroundAudio: boolean;
    } | null = null;

    const bucketValues: Array<typeof activityBuckets.$inferInsert> = [];

    for (const item of intervals) {
      const rawStart = new Date(item.startedAt);
      const end = new Date(item.endedAt);
      if (end <= rawStart) continue;
      if (end.getTime() > nowMs + maxFutureSkewMs) continue;
      if (rawStart.getTime() < nowMs - maxPastSkewMs) continue;

      const clampedStartMs = Math.max(rawStart.getTime(), sourceWatermark);
      if (end.getTime() <= clampedStartMs) continue;
      sourceWatermark = Math.max(sourceWatermark, end.getTime());

      // Keep latest Chromium extension domain/focus state isolated per (userId, browserFamily)
      const extBrowserFamily = getBrowserFamily(item.appName) ?? 'unknown';
      const userExtMap = getUserExtMap(userId);
      if (source === 'extension') {
        userExtMap.set(extBrowserFamily, {
          browserFamily: extBrowserFamily,
          activeDomain: normalizeDomain(item.browserActiveDomain ?? item.domain ?? null),
          audibleDomain: normalizeDomain(item.browserAudibleDomain ?? null),
          browserHasFocus: Boolean(item.browserHasFocus),
          updatedAtMs: nowMs,
        });
      }

      const extFreshMs = 40_000; // Matches 30s MV3 alarm + 10s network buffer
      const trayBrowserFamily = getBrowserFamily(item.appName);
      const exactBrowserExt = trayBrowserFamily ? userExtMap.get(trayBrowserFamily) : undefined;
      const hasInlineExt =
        item.browserActiveDomain !== undefined || item.browserHasFocus !== undefined;
      const hasExactFreshExt = Boolean(
        exactBrowserExt && nowMs - exactBrowserExt.updatedAtMs <= extFreshMs
      );
      const hasDeviceExt = nowMs - latestExtDeviceSeenMs <= EXTENSION_HEARTBEAT_CONNECTED_SEC * 1000;

      // For foreground browser intervals: ONLY match an extension snapshot from the SAME browser family!
      const exactMatchesBrowserFocus = Boolean(
        hasExactFreshExt &&
          (exactBrowserExt!.browserHasFocus || nowMs - exactBrowserExt!.updatedAtMs <= 6_000)
      );

      // For non-browser foreground apps (e.g. VS Code): find any fresh background audible media domain
      let backgroundAudibleDomain: string | null = null;
      if (source === 'tray' && !trayBrowserFamily) {
        for (const snap of userExtMap.values()) {
          if (nowMs - snap.updatedAtMs <= extFreshMs) {
            const candidate = snap.audibleDomain ?? (!snap.browserHasFocus ? snap.activeDomain : null);
            if (candidate) {
              backgroundAudibleDomain = candidate;
              break;
            }
          }
        }
      }

      const mergedExt = hasInlineExt
        ? {
            activeDomain: normalizeDomain(item.browserActiveDomain ?? item.domain ?? null),
            browserHasFocus: Boolean(item.browserHasFocus),
            isIdle: item.isIdle,
          }
        : source === 'tray' && trayBrowserFamily
          ? exactMatchesBrowserFocus
            ? {
                activeDomain: exactBrowserExt!.activeDomain,
                browserHasFocus: exactBrowserExt!.browserHasFocus,
                isIdle: item.isIdle,
              }
            : null
          : source === 'tray' && backgroundAudibleDomain
            ? {
                activeDomain: backgroundAudibleDomain,
                browserHasFocus: false,
                isIdle: item.isIdle,
              }
            : null;

      // Never claim an extension is connected for an unrelated foreground browser family!
      const extensionConnected =
        source === 'extension' ||
        hasInlineExt ||
        (trayBrowserFamily
          ? exactMatchesBrowserFocus
          : Boolean(backgroundAudibleDomain) || (hasDeviceExt && nowMs - latestExtDeviceSeenMs <= extFreshMs));

      const start = new Date(clampedStartMs);
      const durationSec = Math.min(
        300,
        Math.max(1, Math.round((end.getTime() - clampedStartMs) / 1000))
      );

      // Privacy guarantee: windowTitle is never persisted; browser classification relies on extension domain
      const result = classifyInterval(
        {
          appName: item.appName,
          windowTitle: null,
          isIdle: item.isIdle,
          screenLocked: item.screenLocked,
          inputEntropyScore: item.inputEntropyScore,
          durationSec,
        },
        mergedExt,
        typedRules,
        overrides.map((o) => ({ domainOrUrl: o.domainOrUrl })),
        {
          source,
          trayActive,
          extensionConnected,
        }
      );

      const safeDomain = normalizeDomain(result.resolvedDomain);

      // Avoid double-counting seconds when Desktop Tray is already actively clocking the same session
      if (!trayActive) {
        if (result.verdict === 'productive') addFocused += durationSec;
        else if (result.verdict === 'neutral') addNeutral += durationSec;
        else if (result.verdict === 'distracting') addDistracted += durationSec;
        else if (result.verdict === 'idle') addIdle += durationSec;
        else addUnverified += durationSec;

        bucketValues.push({
          sessionId: session.id,
          userId,
          startedAt: start,
          endedAt: end,
          durationSec,
          appName: item.appName,
          domain: safeDomain,
          isIdle: result.verdict === 'idle',
          isBackgroundAudio: result.isBackgroundAudio,
          category: result.verdict,
          anomalyFlag: result.anomaly,
        });
      }

      if (!item.isIdle && result.verdict !== 'idle' && end > latestActiveInputAt) {
        latestActiveInputAt = end;
      }

      lastClassified = {
        appName: trayActive ? session.liveAppName ?? item.appName : item.appName,
        domain: trayActive ? (safeDomain ?? session.liveDomain) : safeDomain,
        verdict: trayActive ? session.liveVerdict ?? result.verdict : result.verdict,
        isBackgroundAudio:
          trayActive && !item.browserHasFocus
            ? Boolean(safeDomain)
            : result.isBackgroundAudio,
      };
    }

    sourceWatermarks.set(sourceKey, sourceWatermark);

    if (bucketValues.length > 0) {
      await db.insert(activityBuckets).values(bucketValues);
    }

    const nextFocused = session.focusedSeconds + addFocused;
    const nextNeutral = session.neutralSeconds + addNeutral;
    const nextDistracted = session.distractedSeconds + addDistracted;
    const nextIdle = session.idleSeconds + addIdle;
    const nextUnverified = session.unverifiedSeconds + addUnverified;

    const wallElapsedSec = Math.max(
      session.durationSeconds,
      Math.floor((nowMs - session.startedAt.getTime()) / 1000)
    );
    const trackingMetrics = computeSessionFocusMetrics({
      focusedSeconds: nextFocused,
      neutralSeconds: nextNeutral,
      distractedSeconds: nextDistracted,
      idleSeconds: nextIdle,
      unverifiedSeconds: nextUnverified,
      totalSessionDurationSec: wallElapsedSec,
    });

    const trayDevices = userDevices.filter((d) => d.deviceType === 'tray');
    const latestTrayDbMs = trayDevices.reduce(
      (max, d) => Math.max(max, d.lastSeenAt ? d.lastSeenAt.getTime() : 0),
      recentTrayAt
    );
    const effectiveTrayMs = source === 'tray' ? nowMs : Math.max(recentTrayAt, latestTrayDbMs);
    const effectiveExtMs =
      source === 'extension'
        ? nowMs
        : Math.max(latestExtUpdatedAtMs(userId), latestExtDeviceSeenMs);

    const companionStatus = computeCompanionIntegrity({
      hasDesktopDevice: trayDevices.length > 0 || effectiveTrayMs > 0,
      hasExtensionDevice: extDevices.length > 0 || effectiveExtMs > 0,
      desktopLastSeenAt: effectiveTrayMs > 0 ? new Date(effectiveTrayMs) : null,
      extensionLastSeenAt: effectiveExtMs > 0 ? new Date(effectiveExtMs) : null,
      nowMs,
    });

    const [updatedSession] = await db
      .update(taskSessions)
      .set({
        lastHeartbeatAt: new Date(nowMs),
        lastActiveInputAt: latestActiveInputAt,
        focusedSeconds: nextFocused,
        neutralSeconds: nextNeutral,
        distractedSeconds: nextDistracted,
        idleSeconds: nextIdle,
        unverifiedSeconds: nextUnverified,
        focusScore: trackingMetrics.focusScore,
        liveAppName: lastClassified?.appName ?? session.liveAppName,
        liveDomain: lastClassified ? lastClassified.domain : session.liveDomain,
        liveVerdict: lastClassified?.verdict ?? session.liveVerdict,
        liveIsBackgroundAudio: lastClassified?.isBackgroundAudio ?? session.liveIsBackgroundAudio,
      })
      .where(eq(taskSessions.id, session.id))
      .returning();

    hub.emitWorkspace('focus:live_badge', {
      taskId: session.taskId,
      userId,
      sessionId: session.id,
      focusScore: trackingMetrics.focusScore,
      focusStatus: trackingMetrics.focusStatus,
      trackingCoveragePct: trackingMetrics.trackingCoveragePct,
      trackingMetrics,
      companionStatus,
      liveAppName: updatedSession.liveAppName,
      liveDomain: updatedSession.liveDomain,
      liveVerdict: updatedSession.liveVerdict,
      liveIsBackgroundAudio: updatedSession.liveIsBackgroundAudio,
    });

    return {
      acceptedIntervals: bucketValues.length,
      focusScore: trackingMetrics.focusScore,
      focusStatus: trackingMetrics.focusStatus,
      trackingCoveragePct: trackingMetrics.trackingCoveragePct,
      trackingMetrics,
      companionStatus,
      session: updatedSession,
    };
  });

  function normalizeRulePattern(
    raw: string,
    matchType: 'domain' | 'app'
  ): { pattern: string | null; error?: string } {
    const trimmed = raw.trim().replace(/^["']+|["']+$/g, '');
    if (!trimmed) {
      return { pattern: null, error: 'Enter a domain or application name.' };
    }
    if (matchType === 'domain') {
      const normalized = normalizeDomain(trimmed);
      if (!normalized || /\s/.test(normalized) || (!normalized.includes('.') && normalized !== 'localhost')) {
        return {
          pattern: null,
          error: 'Enter a valid domain such as github.com or youtube.com.',
        };
      }
      return { pattern: normalized };
    }
    const base = normalizeApplication(trimmed);
    if (base.length < 2 || base.length > 200 || /[<>:"|?*\u0000-\u001f]/.test(base)) {
      return { pattern: null, error: 'Enter a valid application name such as Code.exe or Antigravity.exe.' };
    }
    return { pattern: base };
  }

  async function saveRule(data: { pattern: string; matchType: 'domain' | 'app'; category: string }, userId: string, id?: string) {
    return db.transaction(async (tx) => {
      // Keep normalization-aware duplicate checks and writes atomic for workspace rules.
      await tx.execute(sql`LOCK TABLE focus_rules IN SHARE ROW EXCLUSIVE MODE`);
      const candidates = await tx.select().from(focusRules).where(eq(focusRules.matchType, data.matchType));
      const duplicate = candidates.find((rule) => rule.id !== id
        && normalizeRulePattern(rule.pattern, data.matchType).pattern === data.pattern);
      if (duplicate) return { duplicate };
      const [rule] = id
        ? await tx.update(focusRules).set(data).where(eq(focusRules.id, id)).returning()
        : await tx.insert(focusRules).values({ ...data, createdBy: userId }).returning();
      return { rule };
    });
  }

  const ruleIdSchema = { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } };

  app.get('/api/focus-rules', { preHandler: authenticateRequest }, async () => {
    const rules = await db.select().from(focusRules).orderBy(desc(focusRules.createdAt));
    return { rules };
  });

  app.post('/api/focus-rules', { preHandler: authenticateRequest }, async (request, reply) => {
    if (request.authUser!.deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const parsed = FocusRuleSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Enter a pattern, match type, and category.',
        issues: parsed.error.issues,
      });
    }
    const norm = normalizeRulePattern(parsed.data.pattern, parsed.data.matchType);
    if (!norm.pattern) {
      return reply.code(400).send({ error: 'INVALID_PATTERN', message: norm.error });
    }
    const { duplicate, rule } = await saveRule({ ...parsed.data, pattern: norm.pattern }, request.authUser!.userId);
    if (duplicate) {
      return reply.code(409).send({
        error: 'DUPLICATE_RULE',
        message: '"' + norm.pattern + '" already has a rule (' + duplicate.category + '). Edit its classification in the list below.',
      });
    }
    hub.emitWorkspace('focus_rules:updated', { rule });
    return reply.code(201).send({ rule });
  });

  app.patch('/api/focus-rules/:id', { preHandler: authenticateRequest, schema: ruleIdSchema }, async (request, reply) => {
    if (request.authUser!.deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const { id } = request.params as { id: string };
    const [existing] = await db.select().from(focusRules).where(eq(focusRules.id, id));
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Focus rule not found.' });
    const parsed = FocusRuleSchema.partial().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Check the pattern, type, and classification.' });
    const matchType = parsed.data.matchType ?? existing.matchType as 'domain' | 'app';
    const category = parsed.data.category ?? existing.category;
    const raw = parsed.data.pattern ?? existing.pattern;
    const norm = normalizeRulePattern(raw, matchType);
    if (!norm.pattern) return reply.code(400).send({ error: 'INVALID_PATTERN', message: norm.error });
    const { duplicate, rule } = await saveRule({ pattern: norm.pattern, matchType, category }, request.authUser!.userId, id);
    if (!rule && !duplicate) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Focus rule not found.' });
    if (duplicate) return reply.code(409).send({ error: 'DUPLICATE_RULE', message: 'Another rule already exists for "' + norm.pattern + '".' });
    hub.emitWorkspace('focus_rules:updated', { rule });
    return { rule };
  });

  app.delete('/api/focus-rules/:id', { preHandler: authenticateRequest, schema: ruleIdSchema }, async (request, reply) => {
    if (request.authUser!.deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const { id } = request.params as { id: string };
    const [deleted] = await db.delete(focusRules).where(eq(focusRules.id, id)).returning();
    if (!deleted) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Focus rule not found.' });
    hub.emitWorkspace('focus_rules:updated', { deletedId: id });
    return { ok: true, deletedId: id };
  });

  app.post('/api/tasks/:id/work-overrides', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = TaskWorkOverrideSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (task.assigneeId !== request.authUser!.userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const [override] = await db
      .insert(taskWorkOverrides)
      .values({
        taskId: id,
        userId: request.authUser!.userId,
        domainOrUrl: parsed.data.domainOrUrl,
        reason: parsed.data.reason,
      })
      .returning();

    hub.emitWorkspace('task:override_added', { taskId: id, override });
    return reply.code(201).send({ override });
  });
}
