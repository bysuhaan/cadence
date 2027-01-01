import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TASK_CATEGORIES,
  parseSmartTaskInput,
} from './taskCreation.js';

const MEMBERS = [
  { id: 'u-1', name: 'Aryan' },
  { id: 'u-2', name: 'Riya' },
  { id: 'u-3', name: 'Kabir' },
];

describe('parseSmartTaskInput', () => {
  it('parses shorthand tokens (@Name, date/time, duration, #Subcategory, !Priority)', () => {
    const base = new Date(2026, 11, 18, 10, 0, 0);
    const parsed = parseSmartTaskInput(
      'Fix webhook verification @Riya tomorrow 6pm 45m #Backend !High',
      MEMBERS,
      DEFAULT_TASK_CATEGORIES,
      base
    );

    assert.equal(parsed.cleanTitle, 'Fix webhook verification');
    assert.equal(parsed.assignee?.id, 'u-2');
    assert.equal(parsed.assignee?.name, 'Riya');
    assert.equal(parsed.category?.categoryId, 'development');
    assert.equal(parsed.category?.subcategoryId, 'sub-dev-backend');
    assert.equal(parsed.category?.subcategoryName, 'Backend');
    assert.equal(parsed.priority?.level, 'high');
    assert.equal(parsed.duration?.minutes, 45);
    assert.ok(parsed.deadline);
    const due = new Date(parsed.deadline!.dueAtIso);
    assert.equal(due.getDate(), 19);
    assert.equal(due.getHours(), 18);
    assert.equal(due.getMinutes(), 0);
    assert.equal(parsed.deadline!.isAmbiguous, false);
  });

  it('parses natural phrasing ("to Kabir tomorrow at 5pm, takes 1 hour")', () => {
    const base = new Date(2026, 11, 18, 10, 0, 0);
    const parsed = parseSmartTaskInput(
      'Send client report to Kabir tomorrow at 5pm, takes 1 hour',
      MEMBERS,
      DEFAULT_TASK_CATEGORIES,
      base
    );

    assert.equal(parsed.cleanTitle, 'Send client report');
    assert.equal(parsed.assignee?.id, 'u-3');
    assert.equal(parsed.duration?.minutes, 60);
    const due = new Date(parsed.deadline!.dueAtIso);
    assert.equal(due.getDate(), 19);
    assert.equal(due.getHours(), 17);
  });

  it('marks standalone weekday/day without explicit time as ambiguous instead of silently assuming', () => {
    const base = new Date(2026, 11, 18, 10, 0, 0);
    const parsed = parseSmartTaskInput(
      'Review contract Friday #Legal',
      MEMBERS,
      DEFAULT_TASK_CATEGORIES,
      base
    );

    assert.equal(parsed.cleanTitle, 'Review contract');
    assert.equal(parsed.category?.categoryId, 'legal');
    assert.equal(parsed.deadline?.isAmbiguous, true);
  });
});
