import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeLeaderboardEntry, rankLeaderboard } from './scoring.js';

describe('leaderboard scoring', () => {
  it('penalizes slips and overdue hours transparently and ranks correctly', () => {
    const ranked = rankLeaderboard([
      {
        userId: 'u1',
        name: 'Aryan',
        completedTotal: 10,
        completedOnTime: 9,
        activeStreakDays: 5,
        averageFocusScore: 88,
        estimateSamples: [{ expectedMinutes: 60, actualMinutes: 66 }],
        totalSlips: 1,
        totalOverdueHours: 0.5,
      },
      {
        userId: 'u2',
        name: 'Riya',
        completedTotal: 10,
        completedOnTime: 5,
        activeStreakDays: 0,
        averageFocusScore: 60,
        estimateSamples: [{ expectedMinutes: 60, actualMinutes: 120 }],
        totalSlips: 4,
        totalOverdueHours: 5,
      },
    ]);

    assert.equal(ranked[0].name, 'Aryan');
    assert.ok(ranked[0].accountabilityScore > ranked[1].accountabilityScore);
    assert.equal(ranked[1].penalties.slipPenalty, 20);
    assert.equal(ranked[1].penalties.overduePenalty, 10);
  });

  it('floors accountabilityScore at 0', () => {
    const entry = computeLeaderboardEntry({
      userId: 'u3',
      name: 'Sam',
      completedTotal: 4,
      completedOnTime: 0,
      activeStreakDays: 0,
      averageFocusScore: 20,
      estimateSamples: [],
      totalSlips: 10,
      totalOverdueHours: 10,
    });
    assert.equal(entry.accountabilityScore, 0);
  });

  it('ensures missing focus/activity never improves rankings above tracked genuine work', () => {
    const ranked = rankLeaderboard([
      {
        userId: 'u-slack',
        name: 'UnverifiedUser',
        completedTotal: 0,
        completedOnTime: 0,
        activeStreakDays: 0,
        averageFocusScore: null,
        trackingCoveragePct: 0,
        estimateSamples: [],
        totalSlips: 0,
        totalOverdueHours: 0,
      },
      {
        userId: 'u-worker',
        name: 'TrackedWorker',
        completedTotal: 3,
        completedOnTime: 3,
        activeStreakDays: 1,
        averageFocusScore: 72,
        trackingCoveragePct: 95,
        estimateSamples: [{ expectedMinutes: 60, actualMinutes: 65 }],
        totalSlips: 0,
        totalOverdueHours: 0,
      },
    ]);

    assert.equal(ranked[0].name, 'TrackedWorker');
    assert.equal(ranked[1].name, 'UnverifiedUser');
    assert.equal(ranked[1].averageFocusScorePct, null);
    assert.equal(ranked[1].focusStatus, 'unverified');
    assert.equal(ranked[1].accountabilityScore, 0);
  });
});
