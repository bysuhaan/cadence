import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { computeSessionFocusMetrics } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { activityBuckets, taskBlockers, taskSessions, tasks } from '../../db/schema.js';

export function registerTimelineRoutes(
  app: FastifyInstance,
  db: Database,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/timeline/privacy', { preHandler: authenticateRequest }, async () => {
    return {
      collectedOnlyDuringActiveSessions: true,
      untrackedOutsideSessions: true,
      neverCollected: [
        'Keystrokes or keylogging',
        'Automatic screenshots',
        'Clipboard contents',
        'Message or email contents',
        'Passwords or auth tokens',
        'Sensitive URL query strings or full paths',
      ],
      storedFields: ['appName', 'domain', 'isIdle', 'isBackgroundAudio', 'category', 'durationSec'],
      peerVisibleSummary: ['Focus Score %', 'Productive/Distracted/Idle totals', 'Foreground app & domain summary'],
    };
  });

  app.get('/api/timeline', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { date?: string; userId?: string };
    const dateStr = q.date || new Date().toISOString().slice(0, 10);
    const targetUserId = q.userId || request.authUser!.userId;

    const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
    const dayEnd = new Date(`${dateStr}T23:59:59.999Z`);

    const [sessions, userTasks, blockers] = await Promise.all([
      db
        .select()
        .from(taskSessions)
        .where(
          and(
            eq(taskSessions.userId, targetUserId),
            gte(taskSessions.startedAt, dayStart),
            lte(taskSessions.startedAt, dayEnd)
          )
        )
        .orderBy(asc(taskSessions.startedAt)),
      db.select().from(tasks).where(eq(tasks.assigneeId, targetUserId)),
      db
        .select()
        .from(taskBlockers)
        .where(
          and(
            eq(taskBlockers.declaredBy, targetUserId),
            gte(taskBlockers.createdAt, dayStart),
            lte(taskBlockers.createdAt, dayEnd)
          )
        )
        .orderBy(asc(taskBlockers.createdAt)),
    ]);

    const taskById = new Map(userTasks.map((t) => [t.id, t]));
    const buckets = await db
      .select()
      .from(activityBuckets)
      .where(
        and(
          eq(activityBuckets.userId, targetUserId),
          gte(activityBuckets.startedAt, dayStart),
          lte(activityBuckets.startedAt, dayEnd)
        )
      )
      .orderBy(asc(activityBuckets.startedAt));

    type TimelineEntry = {
      id: string;
      kind: 'session' | 'break' | 'untracked' | 'blocker' | 'activity';
      startedAt: string;
      endedAt: string;
      label: string;
      taskId?: string;
      category?: string;
      appName?: string;
      domain?: string | null;
      isBackgroundAudio?: boolean;
      endReason?: string | null;
    };

    const entries: TimelineEntry[] = [];
    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i];
      const end = s.endedAt ?? new Date();
      const task = taskById.get(s.taskId);

      // Classify gaps between explicit sessions cleanly: 5-25m = break, longer = untracked (never idle/distracted!)
      if (i > 0) {
        const prevEnd = sessions[i - 1].endedAt ?? sessions[i - 1].startedAt;
        const gapMin = (s.startedAt.getTime() - prevEnd.getTime()) / 60_000;
        if (gapMin >= 5 && gapMin <= 25) {
          entries.push({
            id: `break-${i}`,
            kind: 'break',
            startedAt: prevEnd.toISOString(),
            endedAt: s.startedAt.toISOString(),
            label: 'Break',
          });
        } else if (gapMin > 25) {
          entries.push({
            id: `untracked-${i}`,
            kind: 'untracked',
            startedAt: prevEnd.toISOString(),
            endedAt: s.startedAt.toISOString(),
            label: 'Untracked (no active task)',
          });
        }
      }

      entries.push({
        id: s.id,
        kind: 'session',
        startedAt: s.startedAt.toISOString(),
        endedAt: end.toISOString(),
        label: task?.title ?? 'Task session',
        taskId: s.taskId,
        endReason: s.endReason,
      });
    }

    for (const b of blockers) {
      entries.push({
        id: `blocker-${b.id}`,
        kind: 'blocker',
        startedAt: b.createdAt.toISOString(),
        endedAt: (b.resolvedAt ?? new Date()).toISOString(),
        label: `Blocked: ${b.reason}`,
        taskId: b.taskId,
      });
    }

    const completedTodayCount = userTasks.filter(
      (t) =>
        t.status === 'done' &&
        t.completedAt &&
        t.completedAt.toISOString().slice(0, 10) === dateStr
    ).length;

    const committedTodayCount = userTasks.filter(
      (t) =>
        t.committedDate === dateStr ||
        (t.completedAt && t.completedAt.toISOString().slice(0, 10) === dateStr)
    ).length;

    const focusedSec = sessions.reduce((a, s) => a + s.focusedSeconds, 0);
    const neutralSec = sessions.reduce((a, s) => a + s.neutralSeconds, 0);
    const distractedSec = sessions.reduce((a, s) => a + s.distractedSeconds, 0);
    const idleSec = sessions.reduce((a, s) => a + s.idleSeconds, 0);
    const unverifiedLoggedSec = sessions.reduce((a, s) => a + s.unverifiedSeconds, 0);
    const totalSessionDurationSec = sessions.reduce((a, s) => {
      const endMs = s.endedAt ? s.endedAt.getTime() : Date.now();
      return a + Math.max(s.durationSeconds, Math.max(0, Math.floor((endMs - s.startedAt.getTime()) / 1000)));
    }, 0);
    const metrics = computeSessionFocusMetrics({
      focusedSeconds: focusedSec,
      neutralSeconds: neutralSec,
      distractedSeconds: distractedSec,
      idleSeconds: idleSec,
      unverifiedSeconds: unverifiedLoggedSec,
      totalSessionDurationSec,
    });

    const appTotals = new Map<string, { appName: string; seconds: number; category: string }>();
    for (const b of buckets) {
      const key = b.domain ? `${b.appName} (${b.domain})` : b.appName;
      const prev = appTotals.get(key) ?? { appName: key, seconds: 0, category: b.category };
      prev.seconds += b.durationSec;
      appTotals.set(key, prev);
    }
    const appBreakdown = Array.from(appTotals.values())
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 8);

    return {
      date: dateStr,
      userId: targetUserId,
      summary: {
        completedCount: completedTodayCount,
        committedCount: committedTodayCount,
        totalSessionSec: metrics.totalSessionDurationSec,
        productiveSec: focusedSec,
        distractedSec,
        idleSec,
        neutralSec,
        unverifiedSec: metrics.unverifiedSec,
        trackingCoveragePct: sessions.length > 0 ? metrics.trackingCoveragePct : null,
        focusScore: metrics.focusScore,
        focusStatus: metrics.focusStatus,
        appBreakdown,
      },
      entries,
      activitySegments: buckets.map((b) => ({
        id: b.id,
        sessionId: b.sessionId,
        startedAt: b.startedAt.toISOString(),
        endedAt: b.endedAt.toISOString(),
        durationSec: b.durationSec,
        appName: b.appName,
        domain: b.domain,
        category: b.category,
        isIdle: b.isIdle,
        isBackgroundAudio: b.isBackgroundAudio,
      })),
    };
  });
}
