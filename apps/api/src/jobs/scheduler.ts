import { and, eq, inArray, isNull, lte, ne } from 'drizzle-orm';
import { computeSessionFocusMetrics } from '@tracker/shared';
import type { Database } from '../db/index.js';
import {
  companionDevices,
  capacityAdjustments,
  fileDownloads,
  fileExpiryReminders,
  userCapacities,
  reports,
  storedFiles,
  tasks,
  taskSessions,
  users,
  weeklySnapshots,
} from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { RealtimeHub } from '../plugins/socket.js';
import type { NotificationService } from '../modules/notifications/service.js';
import { getLocalClock, isQuietTime, timeToMinutes } from '../lib/localTime.js';
import { cleanupAbandonedStagingFiles, deleteStoredFile } from '../lib/storage.js';
import { canUserAccessFile } from '../modules/fileHub/routes.js';
import { buildWeeklyRetrospective } from '../modules/leaderboard/routes.js';

function getLocalDateKey(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function createSchedulerJobs(
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService
) {
  async function runReminderTick(now = new Date()) {
    const twoHoursLater = new Date(now.getTime() + 2 * 3_600_000);
    const oneHourAgo = new Date(now.getTime() - 1 * 3_600_000);

    const openTasks = await db
      .select()
      .from(tasks)
      .where(inArray(tasks.status, ['committed_today', 'in_progress', 'pending_signoff']));

    for (const task of openTasks) {
      const dueIso = task.dueAt.toISOString();

      // 1. 2-hour pre-deadline warning
      if (task.dueAt > now && task.dueAt <= twoHoursLater) {
        await notificationService.dispatch({
          userId: task.assigneeId,
          type: 'deadline_2h_warning',
          title: `2 hours left: "${task.title}"`,
          body: `Due at ${dueIso}. Lock in and start if you haven't yet.`,
          taskId: task.id,
          dedupeKey: `due_2h:${task.id}:${dueIso}`,
        });
      }

      // 2. 1-hour overdue escalation
      if (task.dueAt <= oneHourAgo) {
        const sent = await notificationService.dispatch({
          userId: task.assigneeId,
          type: 'deadline_1h_overdue',
          title: `Overdue (1h+): "${task.title}"`,
          body: `This commitment passed its deadline (${dueIso}). Finish it or request a reschedule.`,
          taskId: task.id,
          dedupeKey: `overdue_1h:${task.id}:${dueIso}`,
        });

        if (sent.created) {
          const peers = await db
            .select({ id: users.id })
            .from(users)
            .where(ne(users.id, task.assigneeId));
          const [assignee] = await db
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, task.assigneeId))
            .limit(1);
          await notificationService.dispatchToMany(
            peers.map((p) => p.id),
            {
              type: 'peer_overdue_alert',
              title: `${assignee?.name ?? 'Teammate'} is 1h+ overdue`,
              body: `"${task.title}" missed its deadline.`,
              taskId: task.id,
              actorId: task.assigneeId,
              dedupePrefix: `peer_overdue_1h:${task.id}:${dueIso}`,
              sendEmail: false,
            }
          );
        }
      }
    }
  }

  async function runDailyReviewTick(now = new Date()) {
    const schedules = await db.select({ userId: users.id, timezone: users.timezone, settings: userCapacities })
      .from(userCapacities).innerJoin(users, eq(users.id, userCapacities.userId));
    for (const { userId, timezone, settings } of schedules) {
      const local = getLocalClock(now, timezone);
      if (local.minutes < timeToMinutes(settings.dailyReviewTime)
        || !settings.workingDays.includes(local.day)
        || isQuietTime(local.minutes, settings.quietHoursStart, settings.quietHoursEnd)) continue;
      const [leave] = await db.select({ date: capacityAdjustments.date }).from(capacityAdjustments)
        .where(and(eq(capacityAdjustments.userId, userId), eq(capacityAdjustments.date, local.date), eq(capacityAdjustments.kind, 'leave')));
      if (leave) continue;
      await notificationService.dispatch({
        userId,
        type: 'daily_review',
        title: 'Daily review',
        body: 'Open My Day to review your commitments and focus activity.',
        dedupeKey: 'daily_review:' + userId + ':' + local.date,
        sendEmail: false,
        scheduledAt: now,
      });
    }
  }

  async function runSessionGuardTick(now = new Date()) {
    const activeSessions = await db
      .select({
        session: taskSessions,
        userTimezone: users.timezone,
      })
      .from(taskSessions)
      .innerJoin(users, eq(taskSessions.userId, users.id))
      .where(eq(taskSessions.isActive, true));

    const idleThresholdMs = config.IDLE_AUTO_PAUSE_MINUTES * 60_000;
    const disconnectThresholdMs = config.COMPANION_DISCONNECT_MINUTES * 60_000;

    for (const { session, userTimezone } of activeSessions) {
      let endReason: 'idle_timeout' | 'day_rollover' | 'companion_disconnected' | null = null;

      // 1. Multi-day rollover check in user's local timezone
      const startedDay = getLocalDateKey(session.startedAt, userTimezone);
      const currentDay = getLocalDateKey(now, userTimezone);
      if (startedDay !== currentDay) {
        endReason = 'day_rollover';
      }

      // 2. Idle check if companion telemetry has been active on this session
      const hasTelemetry =
        session.liveAppName !== null ||
        session.lastHeartbeatAt.getTime() - session.startedAt.getTime() > 5_000;

      if (!endReason && hasTelemetry) {
        if (now.getTime() - session.lastHeartbeatAt.getTime() >= disconnectThresholdMs) {
          endReason = 'companion_disconnected';
        } else if (now.getTime() - session.lastActiveInputAt.getTime() >= idleThresholdMs) {
          endReason = 'idle_timeout';
        }
      } else if (!endReason) {
        // Also guard if user has paired active devices that stopped heartbeating
        const activeDevices = await db
          .select({ id: companionDevices.id })
          .from(companionDevices)
          .where(
            and(eq(companionDevices.userId, session.userId), isNull(companionDevices.revokedAt))
          )
          .limit(1);
        if (
          activeDevices.length > 0 &&
          now.getTime() - session.startedAt.getTime() >= disconnectThresholdMs
        ) {
          endReason = 'companion_disconnected';
        }
      }

      if (!endReason) continue;

      const elapsedSec = Math.max(
        session.durationSeconds,
        Math.floor((now.getTime() - session.startedAt.getTime()) / 1000)
      );
      const metrics = computeSessionFocusMetrics({
        focusedSeconds: session.focusedSeconds,
        neutralSeconds: session.neutralSeconds,
        distractedSeconds: session.distractedSeconds,
        idleSeconds: session.idleSeconds,
        unverifiedSeconds: session.unverifiedSeconds,
        totalSessionDurationSec: elapsedSec,
      });

      const [closed] = await db
        .update(taskSessions)
        .set({
          isActive: false,
          endedAt: now,
          endReason,
          durationSeconds: elapsedSec,
          focusScore: metrics.focusScore,
        })
        .where(and(eq(taskSessions.id, session.id), eq(taskSessions.isActive, true)))
        .returning();

      if (!closed) continue;

      const [existingTask] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, session.taskId))
        .limit(1);

      if (existingTask && existingTask.status === 'in_progress') {
        const [updatedTask] = await db
          .update(tasks)
          .set({
            status: 'committed_today',
            needsContinueProgress: true,
            actualSeconds: existingTask.actualSeconds + elapsedSec,
            focusedSeconds: existingTask.focusedSeconds + session.focusedSeconds,
            distractedSeconds: existingTask.distractedSeconds + session.distractedSeconds,
            idleSeconds: existingTask.idleSeconds + session.idleSeconds,
            unverifiedSeconds: existingTask.unverifiedSeconds + session.unverifiedSeconds,
            updatedAt: now,
          })
          .where(eq(tasks.id, existingTask.id))
          .returning();

        hub.emitWorkspace('session:auto_paused', {
          task: updatedTask,
          session: closed,
          reason: endReason,
        });

        await notificationService.dispatch({
          userId: session.userId,
          type: 'session_auto_paused',
          title: `Session paused (${endReason.replace('_', ' ')})`,
          body: `"${updatedTask.title}" was paused. Click Continue Progress when you resume.`,
          taskId: updatedTask.id,
          sendEmail: false,
        });
      }
    }
  }

  async function runTemporaryFilePurgeTick(now = new Date()): Promise<number> {
    // STRICT isolation: ONLY TEMPORARY_TRANSFER rows with expires_at <= now.
    // MARKETPLACE_PERMANENT rows are NEVER selected or purged here.
    const expiredFiles = await db
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.storageClass, 'TEMPORARY_TRANSFER'),
          isNull(storedFiles.deletedAt),
          lte(storedFiles.expiresAt, now)
        )
      );

    let purgedCount = 0;
    for (const file of expiredFiles) {
      await deleteStoredFile(config.UPLOAD_DIR, file.storageKey);
      if (file.thumbnailStorageKey) {
        await deleteStoredFile(config.UPLOAD_DIR, file.thumbnailStorageKey);
      }
      await db
        .update(storedFiles)
        .set({ deletedAt: now })
        .where(eq(storedFiles.id, file.id));

      const affectedReports = await db
        .update(reports)
        .set({ expiredAt: now })
        .where(eq(reports.fileId, file.id))
        .returning();

      for (const r of affectedReports) {
        if (r.recipientId) {
          hub.emitUser(r.recipientId, 'report:expired', { reportId: r.id });
          hub.emitUser(r.senderId, 'report:expired', { reportId: r.id });
        } else {
          hub.emitWorkspace('report:expired', { reportId: r.id });
        }
      }
      hub.emitWorkspace('file:expired', { fileId: file.id });
      purgedCount++;
    }

    // Mark text-only/external-url reports past TTL as expiredAt
    await db
      .update(reports)
      .set({ expiredAt: now })
      .where(and(isNull(reports.expiredAt), lte(reports.expiresAt, now)));

    // Clean abandoned staging files older than 2 hours
    await cleanupAbandonedStagingFiles(config.UPLOAD_DIR, 2 * 3_600_000, now.getTime()).catch(() => {});

    return purgedCount;
  }

  async function runExpiryReminderTick(now = new Date()): Promise<number> {
    const nowMs = now.getTime();
    const windows: Array<{ key: '1h' | '6h' | '24h'; maxMs: number; label: string }> = [
      { key: '1h', maxMs: 1 * 3_600_000, label: 'less than 1 hour' },
      { key: '6h', maxMs: 6 * 3_600_000, label: '6 hours' },
      { key: '24h', maxMs: 24 * 3_600_000, label: '24 hours' },
    ];

    const expiringFiles = await db
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.storageClass, 'TEMPORARY_TRANSFER'),
          isNull(storedFiles.deletedAt),
          lte(storedFiles.expiresAt, new Date(nowMs + 24 * 3_600_000))
        )
      );

    if (expiringFiles.length === 0) return 0;

    const allUsers = await db.select({ id: users.id }).from(users);
    let sentCount = 0;

    for (const u of allUsers) {
      for (const win of windows) {
        const candidates: Array<{ id: string; originalName: string }> = [];
        for (const f of expiringFiles) {
          if (!f.expiresAt) continue;
          const remainingMs = f.expiresAt.getTime() - nowMs;
          if (remainingMs <= 0 || remainingMs > win.maxMs) continue;
          if (!(await canUserAccessFile(db, f, u.id))) continue;

          // Prioritize recipients who have NOT downloaded the file yet
          const [downloaded] = await db
            .select({ id: fileDownloads.id })
            .from(fileDownloads)
            .where(and(eq(fileDownloads.fileId, f.id), eq(fileDownloads.userId, u.id)))
            .limit(1);
          if (downloaded && f.uploaderId !== u.id) continue;

          const [alreadySent] = await db
            .select({ id: fileExpiryReminders.id })
            .from(fileExpiryReminders)
            .where(
              and(
                eq(fileExpiryReminders.userId, u.id),
                eq(fileExpiryReminders.windowKey, win.key),
                eq(fileExpiryReminders.fileId, f.id)
              )
            )
            .limit(1);
          if (alreadySent) continue;

          candidates.push({ id: f.id, originalName: f.originalName });
        }

        if (candidates.length === 0) continue;

        for (const c of candidates) {
          await db
            .insert(fileExpiryReminders)
            .values({ userId: u.id, windowKey: win.key, fileId: c.id, sentAt: now })
            .onConflictDoNothing();
        }

        const firstNames = candidates
          .slice(0, 3)
          .map((c) => c.originalName)
          .join(', ');
        const extra = candidates.length > 3 ? ` +${candidates.length - 3} more` : '';
        await notificationService.dispatch({
          userId: u.id,
          type: 'file_expiring_soon',
          title: `${candidates.length} ${candidates.length === 1 ? 'file expires' : 'files expire'} in ${win.label}`,
          body: `${firstNames}${extra}. Open File Hub to download before automatic deletion.`,
          sendEmail: false,
        });
        sentCount += 1;
      }
    }

    return sentCount;
  }

  async function runReportPurgeTick(now = new Date()): Promise<number> {
    return runTemporaryFilePurgeTick(now);
  }

  async function runWeeklySnapshotTick(now = new Date()) {
    const retro = await buildWeeklyRetrospective(db);
    await db
      .insert(weeklySnapshots)
      .values({
        weekStart: retro.weekStart,
        weekEnd: retro.weekEnd,
        winnerUserId: retro.winner?.userId ?? null,
        payloadJson: retro,
      })
      .onConflictDoNothing({ target: weeklySnapshots.weekStart });
  }

  function start() {
    const minuteTimer = setInterval(() => {
      void runReminderTick().catch((err) => console.error('[scheduler:reminder]', err));
      void runDailyReviewTick().catch((err) => console.error('[scheduler:dailyReview]', err));
      void runSessionGuardTick().catch((err) => console.error('[scheduler:sessionGuard]', err));
    }, 60_000);
    minuteTimer.unref();

    const hourTimer = setInterval(() => {
      void runTemporaryFilePurgeTick().catch((err) => console.error('[scheduler:tempPurge]', err));
      void runExpiryReminderTick().catch((err) => console.error('[scheduler:expiryReminder]', err));
    }, 3_600_000);
    hourTimer.unref();

    const weeklyTimer = setInterval(() => {
      const now = new Date();
      if (now.getUTCDay() === 1 && now.getUTCHours() === 0) {
        void runWeeklySnapshotTick(now).catch((err) => console.error('[scheduler:weekly]', err));
      }
    }, 3_600_000);
    weeklyTimer.unref();

    return {
      stop() {
        clearInterval(minuteTimer);
        clearInterval(hourTimer);
        clearInterval(weeklyTimer);
      },
    };
  }

  return {
    runReminderTick,
    runSessionGuardTick,
    runReportPurgeTick,
    runTemporaryFilePurgeTick,
    runExpiryReminderTick,
    runWeeklySnapshotTick,
    start,
  };
}
