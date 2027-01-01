import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  DESKTOP_HEARTBEAT_CONNECTED_SEC,
  EXTENSION_HEARTBEAT_CONNECTED_SEC,
} from '@tracker/shared';
import { getLocalClock } from '../../lib/localTime.js';
import type { Database } from '../../db/index.js';
import { capacityAdjustments, companionDevices, users } from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';

export type CompanionConnectionState =
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'revoked'
  | 'never_paired';

export type TeamTrackingOverall =
  | 'both_connected'
  | 'partial'
  | 'unavailable'
  | 'reconnecting'
  | 'leave';

export interface SummarizedCompanionStatus {
  state: CompanionConnectionState;
  lastSeenAt: string | null;
}

export interface UserTrackingSummary {
  userId: string;
  overall: TeamTrackingOverall;
  desktop: SummarizedCompanionStatus;
  extension: SummarizedCompanionStatus;
  missing: Array<'desktop' | 'extension'>;
  lastVerifiedAt: string | null;
  connectedCount: number;
  isOnApprovedLeave: boolean;
}

const RECONNECTING_GRACE_SEC = 180;

function evaluateCompanion(
  rows: Array<{ lastSeenAt: Date | null; revokedAt: Date | null }>,
  connectedThresholdSec: number,
  nowMs: number
): SummarizedCompanionStatus {
  if (rows.length === 0) {
    return { state: 'never_paired', lastSeenAt: null };
  }
  const active = rows.filter((r) => !r.revokedAt);
  if (active.length === 0) {
    const latestRevoked = rows.reduce<Date | null>(
      (best, r) => (r.lastSeenAt && (!best || r.lastSeenAt > best) ? r.lastSeenAt : best),
      null
    );
    return { state: 'revoked', lastSeenAt: latestRevoked?.toISOString() ?? null };
  }

  const latestSeen = active.reduce<Date | null>(
    (best, r) => (r.lastSeenAt && (!best || r.lastSeenAt > best) ? r.lastSeenAt : best),
    null
  );
  if (!latestSeen) {
    return { state: 'disconnected', lastSeenAt: null };
  }
  const ageSec = Math.max(0, Math.floor((nowMs - latestSeen.getTime()) / 1000));
  if (ageSec <= connectedThresholdSec) {
    return { state: 'connected', lastSeenAt: latestSeen.toISOString() };
  }
  if (ageSec <= RECONNECTING_GRACE_SEC) {
    return { state: 'reconnecting', lastSeenAt: latestSeen.toISOString() };
  }
  return { state: 'disconnected', lastSeenAt: latestSeen.toISOString() };
}

/**
 * Compute summarized tracking connectivity for active workspace users.
 * NEVER returns device tokens, pairing codes, device IDs, or private identifiers.
 */
export async function computeTeamTrackingStatus(
  db: Database,
  targetUserIds?: string[]
): Promise<UserTrackingSummary[]> {
  const now = new Date();
  const nowMs = now.getTime();

  const userRows = targetUserIds?.length
    ? await db
        .select({ id: users.id, timezone: users.timezone })
        .from(users)
        .where(and(inArray(users.id, targetUserIds), eq(users.isArchived, false)))
    : await db
        .select({ id: users.id, timezone: users.timezone })
        .from(users)
        .where(eq(users.isArchived, false));

  if (userRows.length === 0) return [];
  const ids = userRows.map((u) => u.id);

  const [deviceRows, leaveRows] = await Promise.all([
    db
      .select({
        userId: companionDevices.userId,
        deviceType: companionDevices.deviceType,
        lastSeenAt: companionDevices.lastSeenAt,
        revokedAt: companionDevices.revokedAt,
      })
      .from(companionDevices)
      .where(inArray(companionDevices.userId, ids))
      .orderBy(desc(companionDevices.lastSeenAt)),
    db
      .select({
        userId: capacityAdjustments.userId,
        date: capacityAdjustments.date,
        kind: capacityAdjustments.kind,
      })
      .from(capacityAdjustments)
      .where(and(inArray(capacityAdjustments.userId, ids), eq(capacityAdjustments.kind, 'leave'))),
  ]);

  return userRows.map((u) => {
    const localDate = getLocalClock(now, u.timezone || 'UTC').date;
    const isOnApprovedLeave = leaveRows.some((l) => l.userId === u.id && l.date === localDate);

    const mine = deviceRows.filter((d) => d.userId === u.id);
    const desktop = evaluateCompanion(
      mine.filter((d) => d.deviceType === 'tray'),
      DESKTOP_HEARTBEAT_CONNECTED_SEC,
      nowMs
    );
    const extension = evaluateCompanion(
      mine.filter((d) => d.deviceType === 'extension'),
      EXTENSION_HEARTBEAT_CONNECTED_SEC,
      nowMs
    );

    const missing: Array<'desktop' | 'extension'> = [];
    if (desktop.state !== 'connected') missing.push('desktop');
    if (extension.state !== 'connected') missing.push('extension');
    const connectedCount = 2 - missing.length;

    const latestCandidates = [desktop.lastSeenAt, extension.lastSeenAt].filter(
      (v): v is string => Boolean(v)
    );
    const lastVerifiedAt =
      latestCandidates.length > 0
        ? latestCandidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
        : null;

    let overall: TeamTrackingOverall;
    if (isOnApprovedLeave) {
      overall = 'leave';
    } else if (desktop.state === 'connected' && extension.state === 'connected') {
      overall = 'both_connected';
    } else if (desktop.state === 'connected' || extension.state === 'connected') {
      overall = 'partial';
    } else if (desktop.state === 'reconnecting' || extension.state === 'reconnecting') {
      overall = 'reconnecting';
    } else {
      overall = 'unavailable';
    }

    return {
      userId: u.id,
      overall,
      desktop,
      extension,
      missing,
      lastVerifiedAt,
      connectedCount,
      isOnApprovedLeave,
    };
  });
}

export async function broadcastTrackingStatus(
  db: Database,
  hub: RealtimeHub,
  userId?: string
): Promise<UserTrackingSummary[]> {
  const summaries = await computeTeamTrackingStatus(db, userId ? [userId] : undefined);
  hub.emitWorkspace('tracking:status_changed', {
    statuses: summaries,
    serverTime: new Date().toISOString(),
  });
  return summaries;
}
