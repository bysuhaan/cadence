import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import {
  calculateTimeDebt,
  computeEstimateAccuracyPct,
  computeSessionFocusMetrics,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  capacityAdjustments,
  dailyReceipts,
  taskSessions,
  tasks,
  userCapacities,
  users,
} from '../../db/schema.js';
import { buildLeaderboardSnapshot } from '../leaderboard/routes.js';

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  db: Database,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function generateReceiptData(userId: string, dateStr: string) {
    const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
    const dayEnd = new Date(`${dateStr}T23:59:59.999Z`);

    const [allMyTasks, daySessions, lbSnap] = await Promise.all([
      db.select().from(tasks).where(and(eq(tasks.assigneeId, userId), isNull(tasks.deletedAt))),
      db
        .select()
        .from(taskSessions)
        .where(
          and(
            eq(taskSessions.userId, userId),
            gte(taskSessions.startedAt, dayStart),
            lte(taskSessions.startedAt, dayEnd)
          )
        ),
      buildLeaderboardSnapshot(db),
    ]);

    const committedToday = allMyTasks.filter(
      (t) =>
        t.committedDate === dateStr ||
        (t.completedAt && t.completedAt >= dayStart && t.completedAt <= dayEnd)
    );
    const completedTasks = committedToday.filter((t) => t.status === 'done');
    const awaitingVerification = committedToday.filter((t) => t.status === 'pending_signoff');
    const carriedForward = committedToday.filter(
      (t) => t.status !== 'done' && t.status !== 'pending_signoff'
    );

    const nowMs = Date.now();
    const productiveSeconds = daySessions.reduce((s, x) => s + x.focusedSeconds, 0);
    const neutralSeconds = daySessions.reduce((s, x) => s + x.neutralSeconds, 0);
    const distractedSeconds = daySessions.reduce((s, x) => s + x.distractedSeconds, 0);
    const idleSeconds = daySessions.reduce((s, x) => s + x.idleSeconds, 0);
    const totalSessionDurationSec = daySessions.reduce((s, x) => {
      const endMs = x.endedAt ? x.endedAt.getTime() : nowMs;
      const wallSec = Math.max(0, Math.floor((endMs - x.startedAt.getTime()) / 1000));
      return s + Math.max(x.durationSeconds, wallSec);
    }, 0);
    const unverifiedLoggedSec = daySessions.reduce((s, x) => s + x.unverifiedSeconds, 0);

    const dayMetrics = computeSessionFocusMetrics({
      focusedSeconds: productiveSeconds,
      neutralSeconds,
      distractedSeconds,
      idleSeconds,
      unverifiedSeconds: unverifiedLoggedSec,
      totalSessionDurationSec,
    });
    const focusPct = dayMetrics.focusScore;

    const longestSessionSec = daySessions.reduce(
      (max, s) => Math.max(max, s.focusedSeconds),
      0
    );

    // Deterministic strongest 2-hour focus window
    const hourBuckets = new Map<number, number>();
    for (const s of daySessions) {
      const h = s.startedAt.getUTCHours();
      hourBuckets.set(h, (hourBuckets.get(h) ?? 0) + s.focusedSeconds);
    }
    let bestHour: number | null = null;
    let bestHourSec = 0;
    for (const [h, sec] of hourBuckets) {
      if (sec > bestHourSec) {
        bestHour = h;
        bestHourSec = sec;
      }
    }

    const debt = calculateTimeDebt(
      allMyTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        dueAt: t.dueAt,
        originalDueAt: t.originalDueAt,
        expectedMinutes: t.expectedMinutes,
        originalExpectedMinutes: t.originalExpectedMinutes,
        actualSeconds: t.actualSeconds,
        committedDate: t.committedDate,
        createdAt: t.createdAt,
        completedAt: t.completedAt,
      })),
      dateStr
    );

    const lbEntry = lbSnap.leaderboard.find((e) => e.userId === userId);
    const estimateAccuracyPct = computeEstimateAccuracyPct(
      completedTasks.map((t) => ({
        expectedMinutes: t.expectedMinutes,
        actualMinutes: Math.round(t.actualSeconds / 60),
      }))
    );

    const blockedSeconds = allMyTasks.reduce((s, t) => s + t.blockedSeconds, 0);
    const slipsCount = committedToday.reduce((s, t) => s + t.slipCount, 0);

    // Up to 3 deterministic observations
    const observations: string[] = [];
    if (bestHour !== null && bestHourSec > 0) {
      observations.push(
        `Your strongest focus window was around ${String(bestHour).padStart(2, '0')}:00–${String((bestHour + 2) % 24).padStart(2, '0')}:00 UTC.`
      );
    }
    if (estimateAccuracyPct < 85 && completedTasks.length > 0) {
      observations.push(
        `Completed tasks ran off-estimate (accuracy ${estimateAccuracyPct}%) — consider adjusting buffers.`
      );
    } else if (completedTasks.length > 0) {
      observations.push(
        focusPct !== null
          ? `Delivered ${completedTasks.length}/${committedToday.length} commitments with ${focusPct}% focus (${dayMetrics.trackingCoveragePct}% coverage).`
          : `Delivered ${completedTasks.length}/${committedToday.length} commitments (focus unverified — ${dayMetrics.trackingCoveragePct}% coverage).`
      );
    }
    if (slipsCount > 0) {
      observations.push(`${slipsCount} deadline slip${slipsCount === 1 ? '' : 's'} logged today.`);
    }

    return {
      date: dateStr,
      userId,
      commitmentsDelivered: completedTasks.length,
      commitmentsTotal: committedToday.length,
      awaitingVerificationCount: awaitingVerification.length,
      carriedForwardCount: carriedForward.length,
      totalTrackedSessionSeconds: dayMetrics.totalSessionDurationSec,
      productiveSeconds,
      neutralSeconds,
      distractedSeconds,
      idleSeconds,
      unverifiedSeconds: dayMetrics.unverifiedSec,
      trackingCoveragePct: dayMetrics.trackingCoveragePct,
      focusStatus: dayMetrics.focusStatus,
      focusPct,
      strictFocusPct: dayMetrics.strictFocusScore,
      slipsCount,
      blockedSeconds,
      timeDebt: debt,
      estimationAccuracyPct: completedTasks.length > 0 ? estimateAccuracyPct : 0,
      reliabilityScore: lbEntry?.accountabilityScore ?? 0,
      activeStreakDays: lbEntry?.activeStreakDays ?? 0,
      longestFocusSessionSeconds: longestSessionSec,
      strongestFocusHourUtc: bestHour,
      observations: observations.slice(0, 3),
    };
  }

  app.get('/api/receipts/daily', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { date?: string; userId?: string };
    const dateStr = q.date || new Date().toISOString().slice(0, 10);
    const targetUserId = q.userId || request.authUser!.userId;
    const payload = await generateReceiptData(targetUserId, dateStr);
    return { receipt: payload };
  });

  app.post('/api/receipts/daily/generate', { preHandler: authenticateRequest }, async (request) => {
    const body = (request.body ?? {}) as { date?: string; sharedWithTeam?: boolean };
    const dateStr = body.date || new Date().toISOString().slice(0, 10);
    const userId = request.authUser!.userId;
    const payload = await generateReceiptData(userId, dateStr);

    const [saved] = await db
      .insert(dailyReceipts)
      .values({
        userId,
        date: dateStr,
        sharedWithTeam: Boolean(body.sharedWithTeam),
        payloadJson: payload,
      })
      .onConflictDoUpdate({
        target: [dailyReceipts.userId, dailyReceipts.date],
        set: {
          sharedWithTeam: Boolean(body.sharedWithTeam),
          payloadJson: payload,
        },
      })
      .returning();

    return { savedReceipt: saved };
  });

  app.get('/api/receipts/history', { preHandler: authenticateRequest }, async (request) => {
    const rows = await db
      .select()
      .from(dailyReceipts)
      .where(eq(dailyReceipts.userId, request.authUser!.userId))
      .orderBy(desc(dailyReceipts.date))
      .limit(30);
    return { receipts: rows };
  });

  app.get('/api/heatmap', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as {
      days?: string;
      startDate?: string;
      endDate?: string;
      userId?: string;
    };
    const targetUserId = q.userId || request.authUser!.userId;
    const todayIso = new Date().toISOString().slice(0, 10);

    let start: Date;
    let end: Date;
    if (q.startDate && q.endDate && /^\d{4}-\d{2}-\d{2}$/.test(q.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(q.endDate)) {
      start = new Date(`${q.startDate}T00:00:00.000Z`);
      end = new Date(`${q.endDate}T00:00:00.000Z`);
      if (end.getTime() < start.getTime()) {
        const tmp = start;
        start = end;
        end = tmp;
      }
      const span = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
      if (span > 370) {
        start = new Date(end.getTime() - 369 * 86_400_000);
      }
    } else {
      const days = Math.min(365, Math.max(7, Number(q.days || 90)));
      end = new Date(`${todayIso}T00:00:00.000Z`);
      start = new Date(end.getTime() - (days - 1) * 86_400_000);
    }

    const totalDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    const startStr = start.toISOString().slice(0, 10);
    const endStr = end.toISOString().slice(0, 10);

    const [userTasks, adjustments, capRow, sessions] = await Promise.all([
      db.select().from(tasks).where(and(eq(tasks.assigneeId, targetUserId), isNull(tasks.deletedAt))),
      db.select().from(capacityAdjustments).where(eq(capacityAdjustments.userId, targetUserId)),
      db.select().from(userCapacities).where(eq(userCapacities.userId, targetUserId)).limit(1),
      db
        .select()
        .from(taskSessions)
        .where(
          and(
            eq(taskSessions.userId, targetUserId),
            gte(taskSessions.startedAt, start),
            lte(taskSessions.startedAt, new Date(end.getTime() + 86_400_000))
          )
        ),
    ]);

    const workingDays = new Set<number>(
      Array.isArray(capRow[0]?.workingDays) ? capRow[0].workingDays : [1, 2, 3, 4, 5]
    );
    const leaveDays = new Set(adjustments.filter((a) => a.kind === 'leave').map((a) => a.date));

    const cells = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(start.getTime() + i * 86_400_000);
      const dayKey = d.toISOString().slice(0, 10);
      const dow = d.getUTCDay();
      const isFuture = dayKey > todayIso;

      const dayTasks = userTasks.filter(
        (t) =>
          t.committedDate === dayKey ||
          (t.completedAt && t.completedAt.toISOString().slice(0, 10) === dayKey)
      );
      const completed = dayTasks.filter((t) => t.status === 'done');
      const onTime = completed.filter((t) => t.completedAt && t.completedAt <= t.dueAt);
      const slips = dayTasks.reduce((s, t) => s + t.slipCount, 0);
      const daySessions = sessions.filter(
        (s) => s.startedAt.toISOString().slice(0, 10) === dayKey
      );
      const focusedSec = daySessions.reduce((a, s) => a + s.focusedSeconds, 0);
      const neutralSec = daySessions.reduce((a, s) => a + s.neutralSeconds, 0);
      const distractedSec = daySessions.reduce((a, s) => a + s.distractedSeconds, 0);
      const idleSec = daySessions.reduce((a, s) => a + s.idleSeconds, 0);
      const unverifiedSec = daySessions.reduce((a, s) => a + s.unverifiedSeconds, 0);
      const totalDurSec = daySessions.reduce((a, s) => {
        const endMs = s.endedAt ? s.endedAt.getTime() : Date.now();
        return a + Math.max(s.durationSeconds, Math.max(0, Math.floor((endMs - s.startedAt.getTime()) / 1000)));
      }, 0);
      const dayMetrics = computeSessionFocusMetrics({
        focusedSeconds: focusedSec,
        neutralSeconds: neutralSec,
        distractedSeconds: distractedSec,
        idleSeconds: idleSec,
        unverifiedSeconds: unverifiedSec,
        totalSessionDurationSec: totalDurSec,
      });

      const productiveMin = Math.round(focusedSec / 60);
      const distractedMin = Math.round(distractedSec / 60);
      const idleMin = Math.round(idleSec / 60);
      const neutralMin = Math.round(neutralSec / 60);
      const unverifiedMin = Math.round(dayMetrics.unverifiedSec / 60);

      // Simple per-day reliability indicator grounded strictly in stored tasks & verified focus
      const onTimePct = completed.length > 0 ? Math.round((onTime.length / completed.length) * 100) : 0;
      const focusPart = dayMetrics.focusScore ?? 0;
      const reliabilityScore =
        dayTasks.length === 0 && daySessions.length === 0
          ? null
          : Math.max(
              0,
              Math.min(
                100,
                Math.round(onTimePct * 0.55 + focusPart * 0.45 - slips * 5)
              )
            );

      let dayType:
        | 'approved_leave'
        | 'weekend'
        | 'delivered'
        | 'partial'
        | 'missed'
        | 'no_commitments'
        | 'untracked'
        | 'future' = 'no_commitments';

      if (isFuture) {
        dayType = 'future';
      } else if (leaveDays.has(dayKey)) {
        dayType = 'approved_leave';
      } else if (!workingDays.has(dow) && dayTasks.length === 0) {
        dayType = 'weekend';
      } else if (dayTasks.length === 0) {
        dayType = daySessions.length > 0 ? 'untracked' : 'no_commitments';
      } else if (completed.length === dayTasks.length) {
        dayType = 'delivered';
      } else if (completed.length > 0) {
        dayType = 'partial';
      } else {
        dayType = 'missed';
      }

      cells.push({
        date: dayKey,
        dayType,
        committedCount: dayTasks.length,
        completedCount: completed.length,
        onTimeCount: onTime.length,
        slipsCount: slips,
        productiveMinutes: productiveMin,
        distractedMinutes: distractedMin,
        idleMinutes: idleMin,
        neutralMinutes: neutralMin,
        unverifiedMinutes: unverifiedMin,
        trackingCoveragePct: daySessions.length > 0 ? dayMetrics.trackingCoveragePct : null,
        focusPct: dayMetrics.focusScore,
        reliabilityScore,
      });
    }

    return { startDate: startStr, endDate: endStr, userId: targetUserId, cells };
  });
}
