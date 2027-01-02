import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CreateProjectSchema,
  computeProjectCollaborationSummary,
} from './projects.js';

describe('project collaboration helpers', () => {
  it('computes 3/3 staffing and quorum completion accurately', () => {
    const partial = computeProjectCollaborationSummary(3, [
      { status: 'joined' },
      { status: 'invited' },
      { status: 'declined' },
    ]);
    assert.equal(partial.joinedCount, 1);
    assert.equal(partial.completedCount, 0);
    assert.equal(partial.invitedCount, 1);
    assert.equal(partial.declinedCount, 1);
    assert.equal(partial.isFullyStaffed, false);
    assert.equal(partial.isQuorumCompleted, false);
    assert.equal(partial.staffingRatioLabel, '1/3');
    assert.equal(partial.completionRatioLabel, '0/3');

    const fullNotDone = computeProjectCollaborationSummary(3, [
      { status: 'completed' },
      { status: 'joined' },
      { status: 'joined' },
    ]);
    assert.equal(fullNotDone.joinedCount, 3);
    assert.equal(fullNotDone.completedCount, 1);
    assert.equal(fullNotDone.isFullyStaffed, true);
    assert.equal(fullNotDone.isQuorumCompleted, false);
    assert.equal(fullNotDone.staffingRatioLabel, '3/3');
    assert.equal(fullNotDone.completionRatioLabel, '1/3');
    assert.equal(fullNotDone.staffingPct, 100);
    assert.equal(fullNotDone.completionPct, 33);

    const allDone = computeProjectCollaborationSummary(3, [
      { status: 'completed' },
      { status: 'completed' },
      { status: 'completed' },
    ]);
    assert.equal(allDone.isFullyStaffed, true);
    assert.equal(allDone.isQuorumCompleted, true);
    assert.equal(allDone.completionPct, 100);
  });

  it('supports larger projects and enforces workspace bounds', () => {
    const partial = computeProjectCollaborationSummary(5, [
      { status: 'completed' }, { status: 'completed' }, { status: 'completed' },
      { status: 'joined' }, { status: 'invited' },
    ]);
    assert.equal(partial.isQuorumCompleted, false);
    assert.equal(partial.completionRatioLabel, '3/5');
    assert.equal(partial.isFullyStaffed, false);
    assert.equal(
      CreateProjectSchema.safeParse({ title: 'Launch', requiredPeople: 5 }).success,
      true
    );
    assert.equal(
      CreateProjectSchema.safeParse({ title: 'Too few', requiredPeople: 0 }).success,
      false
    );
    assert.equal(
      CreateProjectSchema.safeParse({ title: 'Too many', requiredPeople: 101 }).success,
      false
    );
  });
});
