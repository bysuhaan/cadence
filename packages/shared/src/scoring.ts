import type { FocusStatus } from './schemas.js';

export interface UserMetricsInput {
  userId: string;
  name: string;
  completedTotal: number;
  completedOnTime: number;
  activeStreakDays: number;
  averageFocusScore: number | null; // 0..100 or null when unverified/insufficient_data
  focusStatus?: FocusStatus;
  trackingCoveragePct?: number | null;
  estimateSamples: Array<{ expectedMinutes: number; actualMinutes: number }>;
  totalSlips: number;
  totalOverdueHours: number;
}

export interface LeaderboardBreakdown {
  userId: string;
  name: string;
  accountabilityScore: number;
  onTimeRatePct: number;
  averageFocusScorePct: number | null;
  focusStatus: FocusStatus;
  trackingCoveragePct: number | null;
  activeStreakDays: number;
  estimateAccuracyPct: number;
  totalSlips: number;
  totalOverdueHours: number;
  penalties: {
    slipPenalty: number;
    overduePenalty: number;
    totalPenalty: number;
  };
  sampleSize: number;
}

export const SCORE_WEIGHTS = {
  onTimeRate: 0.40,
  focusScore: 0.30,
  streak: 0.15,
  estimateAccuracy: 0.15,
  slipPenaltyEach: 5,
  overdueHourPenaltyEach: 2,
  maxStreakTargetDays: 7,
} as const;

export function computeEstimateAccuracyPct(
  samples: Array<{ expectedMinutes: number; actualMinutes: number }>
): number {
  if (samples.length === 0) return 0;
  let sumAccuracy = 0;
  for (const s of samples) {
    if (s.expectedMinutes <= 0) {
      sumAccuracy += 1;
      continue;
    }
    const relError = Math.abs(s.actualMinutes - s.expectedMinutes) / s.expectedMinutes;
    sumAccuracy += Math.max(0, 1 - Math.min(relError, 1));
  }
  return Math.round((sumAccuracy / samples.length) * 100);
}

export function computeLeaderboardEntry(input: UserMetricsInput): LeaderboardBreakdown {
  const hasCompletions = input.completedTotal > 0;
  const onTimeRatePct = hasCompletions
    ? Math.round((input.completedOnTime / input.completedTotal) * 100)
    : 0;

  const hasVerifiedFocus =
    input.averageFocusScore !== null &&
    input.averageFocusScore !== undefined &&
    Number.isFinite(input.averageFocusScore);

  const averageFocusScorePct = hasVerifiedFocus
    ? Math.max(0, Math.min(100, Math.round(input.averageFocusScore as number)))
    : null;

  const focusStatus: FocusStatus =
    input.focusStatus ?? (hasVerifiedFocus ? 'verified' : 'unverified');

  const streakNormalized =
    Math.min(Math.max(0, input.activeStreakDays) / SCORE_WEIGHTS.maxStreakTargetDays, 1) * 100;
  const estimateAccuracyPct = hasCompletions
    ? computeEstimateAccuracyPct(input.estimateSamples)
    : 0;

  // Missing activity / unverified focus receives 0 points rather than a 100% credit fallback
  const focusScoreForWeight = averageFocusScorePct ?? 0;

  const rawPositive =
    onTimeRatePct * SCORE_WEIGHTS.onTimeRate +
    focusScoreForWeight * SCORE_WEIGHTS.focusScore +
    streakNormalized * SCORE_WEIGHTS.streak +
    estimateAccuracyPct * SCORE_WEIGHTS.estimateAccuracy;

  const slipPenalty = Math.max(0, input.totalSlips) * SCORE_WEIGHTS.slipPenaltyEach;
  const overduePenalty = Math.round(
    Math.max(0, input.totalOverdueHours) * SCORE_WEIGHTS.overdueHourPenaltyEach
  );
  const totalPenalty = slipPenalty + overduePenalty;

  const accountabilityScore = Math.max(0, Math.min(100, Math.round(rawPositive - totalPenalty)));

  return {
    userId: input.userId,
    name: input.name,
    accountabilityScore,
    onTimeRatePct,
    averageFocusScorePct,
    focusStatus,
    trackingCoveragePct:
      input.trackingCoveragePct !== undefined && input.trackingCoveragePct !== null
        ? Math.max(0, Math.min(100, Math.round(input.trackingCoveragePct)))
        : null,
    activeStreakDays: input.activeStreakDays,
    estimateAccuracyPct,
    totalSlips: input.totalSlips,
    totalOverdueHours: Number(input.totalOverdueHours.toFixed(1)),
    penalties: {
      slipPenalty,
      overduePenalty,
      totalPenalty,
    },
    sampleSize: input.completedTotal,
  };
}

export function rankLeaderboard(entries: UserMetricsInput[]): LeaderboardBreakdown[] {
  return entries
    .map(computeLeaderboardEntry)
    .sort((a, b) => {
      if (b.accountabilityScore !== a.accountabilityScore) {
        return b.accountabilityScore - a.accountabilityScore;
      }
      if (b.onTimeRatePct !== a.onTimeRatePct) {
        return b.onTimeRatePct - a.onTimeRatePct;
      }
      const covDiff = (b.trackingCoveragePct ?? -1) - (a.trackingCoveragePct ?? -1);
      if (covDiff !== 0) return covDiff;
      return a.totalSlips - b.totalSlips;
    });
}
