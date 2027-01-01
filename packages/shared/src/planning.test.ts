import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeEstimationHistory,
  calculateDailyCapacity,
  calculateTimeDebt,
  parseNaturalCommandTask,
  wouldCreateCycle,
} from './planning.js';

describe('capacity, time debt, estimation, cycle detection, and command parser', () => {
  it('calculates overcommitted capacity deterministically without external AI', () => {
    const report = calculateDailyCapacity(
      {
        workStartHour: 9,
        workStartMinute: 0,
        workEndHour: 17,
        workEndMinute: 30,
        breakMinutes: 60,
        workingDays: [1, 2, 3, 4, 5],
        isWorkingDayToday: true,
        isApprovedLeaveToday: false,
      },
      [
        { id: 't1', title: 'API', expectedMinutes: 300, actualSeconds: 0, category: 'development', status: 'committed_today' },
        { id: 't2', title: 'Tests', expectedMinutes: 225, actualSeconds: 0, category: 'development', status: 'committed_today' },
      ],
      { development: 1.07 },
      new Date('2026-12-18T09:00:00.000Z')
    );
    assert.equal(report.availableMinutes, 450); // 7h 30m
    assert.equal(report.committedWorkloadMinutes, 525); // 8h 45m
    assert.equal(report.state, 'overcommitted');
    assert.ok(report.exceededMinutes > 0);
  });

  it('keeps deadline debt, estimation debt, and carryover debt strictly separate', () => {
    const now = new Date('2026-12-18T14:00:00.000Z');
    const summary = calculateTimeDebt(
      [
        {
          id: 't1',
          title: 'Webhook',
          status: 'committed_today',
          dueAt: new Date('2026-12-18T12:00:00.000Z'), // 120m overdue
          originalDueAt: new Date('2026-12-18T11:00:00.000Z'),
          expectedMinutes: 60,
          originalExpectedMinutes: 45,
          actualSeconds: 60 * 60, // 15m over original estimate
          committedDate: '2026-12-17',
          createdAt: new Date('2026-12-17T10:00:00.000Z'),
          completedAt: null,
        },
      ],
      '2026-12-18',
      now
    );
    assert.equal(summary.deadlineDebtMinutes, 120);
    assert.equal(summary.estimationDebtMinutes, 15);
    assert.equal(summary.carryoverDebtMinutes, 0); // 60m est - 60m actual = 0 remaining
  });

  it('guards against insufficient estimation history (< 3 samples) and suggests median when >= 3', () => {
    const low = analyzeEstimationHistory(
      [{ category: 'development', originalExpectedMinutes: 60, actualMinutes: 90, blockedMinutes: 0, hourOfDay: 10 }],
      'development'
    );
    assert.equal(low.reliable, false);
    assert.equal(low.biasDirection, 'insufficient_data');

    const enough = analyzeEstimationHistory(
      [
        { category: 'development', originalExpectedMinutes: 60, actualMinutes: 85, blockedMinutes: 5, hourOfDay: 10 },
        { category: 'development', originalExpectedMinutes: 60, actualMinutes: 90, blockedMinutes: 0, hourOfDay: 11 },
        { category: 'development', originalExpectedMinutes: 60, actualMinutes: 95, blockedMinutes: 0, hourOfDay: 14 },
      ],
      'development',
      60
    );
    assert.equal(enough.reliable, true);
    assert.equal(enough.medianActualMinutes, 90);
    assert.equal(enough.biasDirection, 'under');
    assert.equal(enough.suggestedMinutes, 90);
  });

  it('prevents circular dependencies cleanly', () => {
    const edges = [
      { taskId: 'B', dependsOnTaskId: 'A' },
      { taskId: 'C', dependsOnTaskId: 'B' },
    ];
    assert.equal(wouldCreateCycle(edges, 'A', 'C'), true);
    assert.equal(wouldCreateCycle(edges, 'D', 'C'), false);
  });

  it('parses natural-language tasks locally', () => {
    const parsed = parseNaturalCommandTask(
      'Finish API integration tomorrow 6pm 2h @Aryan',
      [
        { id: 'u1', name: 'Aryan' },
        { id: 'u2', name: 'Riya' },
      ],
      new Date('2026-12-18T10:00:00')
    );
    assert.equal(parsed.title, 'Finish API integration');
    assert.equal(parsed.expectedMinutes, 120);
    assert.equal(parsed.assigneeId, 'u1');
    assert.ok(parsed.dueAtIso);
  });
});
