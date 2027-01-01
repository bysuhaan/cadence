import type { FastifyInstance } from 'fastify';
import { asc, desc, eq } from 'drizzle-orm';
import {
  computeSessionFocusMetrics,
  rankLeaderboard,
  type UserMetricsInput,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { getLocalClock } from '../../lib/localTime.js';
import { capacityAdjustments, taskSessions, tasks, userCapacities, users, weeklySnapshots } from '../../db/schema.js';

export function computeCurrentStreakDays(
  completedTasks: Array<{ completedAt: Date | null; dueAt: Date }>,
  { now = new Date(), timezone = 'UTC', workingDays = [1, 2, 3, 4, 5], leaveDays = new Set<string>() } = {},
): number {
  const byDay = new Map<string, boolean>();
  for (const t of completedTasks) {
    if (!t.completedAt) continue;
    const day = getLocalClock(t.completedAt, timezone).date;
    const onTime = t.completedAt.getTime() <= t.dueAt.getTime();
    const prev = byDay.get(day);
    byDay.set(day, prev === undefined ? onTime : prev && onTime);
  }
  let streak = 0;
  const cursor = new Date(getLocalClock(now, timezone).date + "T00:00:00Z");
  for (let i = 0; i < 60; i++) {
    const day = cursor.toISOString().slice(0, 10);
    const status = byDay.get(day);
    if (status === true) {
      streak++;
    } else if (status === false) {
      break;
    } else if (i > 0 && workingDays.includes(cursor.getUTCDay()) && !leaveDays.has(day)) {
      break;
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export async function buildLeaderboardSnapshot(db: Database) {
  const [allUsers, allTasks, allSessions, schedules, leaves] = await Promise.all([
    db.select().from(users).where(eq(users.isArchived, false)).orderBy(asc(users.createdAt)),
    db.select().from(tasks),
    db.select().from(taskSessions),
    db.select().from(userCapacities),
    db.select().from(capacityAdjustments).where(eq(capacityAdjustments.kind, "leave")),
  ]);

  const now = new Date();
  const inputs: UserMetricsInput[] = allUsers.map((u) => {
    const myTasks = allTasks.filter((t) => t.assigneeId === u.id);
    const completed = myTasks.filter((t) => t.status === 'done' && t.completedAt);
    const completedOnTime = completed.filter(
      (t) => t.completedAt && t.completedAt.getTime() <= t.dueAt.getTime()
    );

    const mySessions = allSessions.filter((s) => s.userId === u.id && !s.isActive);
    const totalSessionDurationSec = mySessions.reduce((acc, s) => acc + Math.max(0, s.durationSeconds), 0);
    const sessionMetrics = computeSessionFocusMetrics({
      focusedSeconds: mySessions.reduce((acc, s) => acc + s.focusedSeconds, 0),
      neutralSeconds: mySessions.reduce((acc, s) => acc + s.neutralSeconds, 0),
      distractedSeconds: mySessions.reduce((acc, s) => acc + s.distractedSeconds, 0),
      idleSeconds: mySessions.reduce((acc, s) => acc + s.idleSeconds, 0),
      unverifiedSeconds: mySessions.reduce((acc, s) => acc + s.unverifiedSeconds, 0),
      totalSessionDurationSec,
    });

    const estimateSamples = completed.map((t) => ({
      expectedMinutes: t.expectedMinutes,
      actualMinutes: Math.round(t.actualSeconds / 60),
    }));

    const totalSlips = myTasks.reduce((acc, t) => acc + t.slipCount, 0);

    let totalOverdueHours = 0;
    for (const t of myTasks) {
      if (t.status === 'done' && t.completedAt && t.completedAt > t.dueAt) {
        totalOverdueHours += (t.completedAt.getTime() - t.dueAt.getTime()) / 3_600_000;
      } else if (t.status !== 'done' && now > t.dueAt) {
        totalOverdueHours += (now.getTime() - t.dueAt.getTime()) / 3_600_000;
      }
    }

    return {
      userId: u.id,
      name: u.name,
      completedTotal: completed.length,
      completedOnTime: completedOnTime.length,
      activeStreakDays: computeCurrentStreakDays(completed, {
        now,
        timezone: u.timezone,
        workingDays: schedules.find((schedule) => schedule.userId === u.id)?.workingDays,
        leaveDays: new Set(leaves.filter((leave) => leave.userId === u.id).map((leave) => leave.date)),
      }),
      averageFocusScore: sessionMetrics.focusScore,
      focusStatus: sessionMetrics.focusStatus,
      trackingCoveragePct: mySessions.length > 0 ? sessionMetrics.trackingCoveragePct : null,
      estimateSamples,
      totalSlips,
      totalOverdueHours,
    };
  });

  const ranked = rankLeaderboard(inputs);
  return {
    serverTime: now.toISOString(),
    leaderboard: ranked,
  };
}

export async function buildWeeklyRetrospective(db: Database) {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
  const [allUsers, allTasks, snapshots] = await Promise.all([
    db.select().from(users).where(eq(users.isArchived, false)).orderBy(asc(users.createdAt)),
    db.select().from(tasks),
    db.select().from(weeklySnapshots).orderBy(desc(weeklySnapshots.weekStart)).limit(8),
  ]);

  const { leaderboard } = await buildLeaderboardSnapshot(db);

  const memberSummaries = allUsers.map((u) => {
    const memberTasks = allTasks.filter((t) => t.assigneeId === u.id && t.updatedAt >= weekAgo);
    const done = memberTasks.filter((t) => t.status === 'done');
    const onTime = done.filter((t) => t.completedAt && t.completedAt <= t.dueAt).length;
    const slips = memberTasks.reduce((s, t) => s + t.slipCount, 0);
    const focusedMin = Math.round(memberTasks.reduce((s, t) => s + t.focusedSeconds, 0) / 60);
    const distractedMin = Math.round(memberTasks.reduce((s, t) => s + t.distractedSeconds, 0) / 60);
    return {
      userId: u.id,
      name: u.name,
      completedCount: done.length,
      onTimeCount: onTime,
      slipsCount: slips,
      focusedMinutes: focusedMin,
      distractedMinutes: distractedMin,
    };
  });

  const repeatedlyRolledOver = allTasks
    .filter((t) => t.slipCount >= 2 && t.status !== 'done')
    .sort((a, b) => b.slipCount - a.slipCount)
    .slice(0, 10);

  return {
    weekStart: weekAgo.toISOString().slice(0, 10),
    weekEnd: now.toISOString().slice(0, 10),
    winner: leaderboard[0] ?? null,
    leaderboard,
    memberSummaries,
    repeatedlyRolledOver,
    pastSnapshots: snapshots,
  };
}

export function registerLeaderboardRoutes(
  app: FastifyInstance,
  db: Database,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/leaderboard', { preHandler: authenticateRequest }, async () => {
    return buildLeaderboardSnapshot(db);
  });

  app.get('/api/retrospective/weekly', { preHandler: authenticateRequest }, async () => {
    return buildWeeklyRetrospective(db);
  });
}
