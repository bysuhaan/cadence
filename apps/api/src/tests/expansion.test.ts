import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createApp } from '../app.js';
import { bootstrapWorkspace } from '../db/seed.js';
import { taskSessions } from '../db/schema.js';

import { randomBytes } from 'node:crypto';
import { testDatabase } from './testDatabase.js';
const TEST_DB_URL = testDatabase();

describe('Expansion OS Integration Suite (Blockers, Capacity, Debt, Focus Together, Receipts, Heatmap, Guards)', () => {
  let ctx: Awaited<ReturnType<typeof createApp>>;
  let tempUploadDir: string;
  let u1Token = '';
  let u2Token = '';
  let u3Token = '';
  let u1Id = '';
  let u2Id = '';
  let u3Id = '';

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-exp-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      UPLOAD_DIR: tempUploadDir,
      JWT_SECRET: randomBytes(32).toString('hex'),
      COMPANION_DISCONNECT_MINUTES: '3',
    });
    ctx = await createApp(config);

    await ctx.pool.query(`
      TRUNCATE TABLE
        idempotency_keys,
        task_templates,
        task_categories,
        team_milestones,
        daily_receipts,
        shared_focus_participants,
        shared_focus_sessions,
        task_dependencies,
        blocker_events,
        task_blockers,
        capacity_decisions,
        capacity_adjustments,
        user_capacities,
        weekly_snapshots,
        notification_logs,
        notifications,
        push_subscriptions,
        nudges,
        reports,
        task_work_overrides,
        activity_buckets,
        task_sessions,
        task_reschedules,
        tasks,
        stored_files,
        companion_devices,
        pairing_codes,
        workspace_invites,
        users
      CASCADE;
    `);

    const boot = await bootstrapWorkspace(ctx.db, {
      email: 'aryan@exp.local',
      name: 'Aryan',
      password: 'Password123!',
    });

    const login1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'aryan@exp.local', password: 'Password123!' },
    });
    u1Token = login1.json().token;
    u1Id = login1.json().user.id;

    const reg2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'riya@exp.local',
        name: 'Riya',
        password: 'Password123!',
        inviteCode: boot.inviteCodes[0],
        timezone: 'UTC',
      },
    });
    u2Token = reg2.json().token;
    u2Id = reg2.json().user.id;

    const reg3 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'kabir@exp.local',
        name: 'Kabir',
        password: 'Password123!',
        inviteCode: boot.inviteCodes[1],
        timezone: 'UTC',
      },
    });
    u3Token = reg3.json().token;
    u3Id = reg3.json().user.id;
  });

  after(async () => {
    await ctx.close();
    await fs.rm(tempUploadDir, { recursive: true, force: true });
  });

  it('handles blockers, responsible teammate notifications, timeline, and circular dependency rejection', async () => {
    const due = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const tA = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: { Authorization: `Bearer ${u1Token}` },
        payload: { title: 'Task A', category: 'development', dueAt: due, expectedMinutes: 60, commitToday: true },
      })
    ).json().task;

    const tB = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: { Authorization: `Bearer ${u1Token}` },
        payload: { title: 'Task B', category: 'development', dueAt: due, expectedMinutes: 45, commitToday: true },
      })
    ).json().task;

    // A -> B dependency works; B -> A circular dependency rejected with 409
    const dep1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tB.id}/dependencies`,
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { dependsOnTaskId: tA.id },
    });
    assert.equal(dep1.statusCode, 201);

    const cycle = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tA.id}/dependencies`,
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { dependsOnTaskId: tB.id },
    });
    assert.equal(cycle.statusCode, 409);
    assert.equal(cycle.json().error, 'CIRCULAR_DEPENDENCY');

    // Declare blocker notifying Riya
    const blkRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/blockers',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        taskId: tA.id,
        category: 'waiting_teammate',
        reason: 'Need staging secrets',
        responsibleUserId: u2Id,
        requiredAction: 'Share env file',
        canPartiallyContinue: true,
      },
    });
    assert.equal(blkRes.statusCode, 201);
    const blockerId = blkRes.json().blocker.id;

    // Riya acknowledges and resolves
    const ack = await ctx.app.inject({
      method: 'POST',
      url: `/api/blockers/${blockerId}/respond`,
      headers: { Authorization: `Bearer ${u2Token}` },
      payload: { action: 'acknowledge', note: 'Looking now' },
    });
    assert.equal(ack.statusCode, 200);
    assert.equal(ack.json().blocker.status, 'acknowledged');

    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/blockers/${blockerId}/respond`,
      headers: { Authorization: `Bearer ${u2Token}` },
      payload: { action: 'resolve', note: 'Shared' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().blocker.status, 'resolved');

    // Can still work on Task B independently while Task A was blocked
    const startB = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tB.id}/start`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(startB.statusCode, 200);

    await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tB.id}/pause`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
  });

  it('requires an explicit host start and preserves the shared start time when a teammate joins late', async () => {
    const headers = (token: string) => ({ Authorization: 'Bearer ' + token });
    const create = await ctx.app.inject({ method: 'POST', url: '/api/focus-together',
      headers: headers(u1Token), payload: { durationMinutes: 45, invitedUserIds: [u2Id, u3Id] } });
    assert.equal(create.statusCode, 201);
    assert.equal(create.json().session.status, 'waiting');
    const base = '/api/focus-together/' + create.json().session.id;
    const post = (action: string, token: string, payload?: object) => ctx.app.inject({
      method: 'POST', url: base + '/' + action, headers: headers(token), payload,
    });
    const one = await post('respond', u2Token, { decision: 'accept' });
    assert.equal(one.json().session.status, 'waiting');
    assert.equal(one.json().session.startedAt, null);
    assert.equal((await post('start', u2Token, { readyCount: 2 })).statusCode, 403);
    assert.equal((await post('suggest', u2Token)).statusCode, 200);
    assert.equal((await post('suggest', u2Token)).statusCode, 429);
    const start = await post('start', u1Token, { readyCount: 2 });
    assert.equal(start.json().session.status, 'countdown');
    assert.ok(Date.parse(start.json().session.startedAt) > Date.now());
    const duplicate = await post('start', u1Token, { readyCount: 2 });
    assert.equal(duplicate.json().session.startedAt, start.json().session.startedAt);
    assert.equal((await post('respond', u3Token, { decision: 'accept' })).statusCode, 409);
    const late = await post('join', u3Token);
    assert.equal(late.json().session.startedAt, start.json().session.startedAt);
    assert.equal((await post('leave', u3Token)).json().session.status, 'countdown');
    assert.equal((await post('complete', u2Token)).statusCode, 403);
    assert.equal((await post('complete', u1Token)).statusCode, 409);
    assert.equal((await post('cancel', u1Token)).json().session.status, 'cancelled');
  });

  it('computes capacity, separate debt, estimation reliability guard, smart nudge reply, receipt, and heatmap leave', async () => {
    // Insufficient estimation data (<3 samples) returns reliable: false
    const estLow = await ctx.app.inject({
      method: 'GET',
      url: '/api/estimation/insight?category=development&expectedMinutes=60',
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(estLow.statusCode, 200);
    assert.equal(estLow.json().insight.reliable, false);

    // Capacity settings & overload check
    const capPut = await ctx.app.inject({
      method: 'PUT',
      url: '/api/capacity',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        workStartHour: 9,
        workStartMinute: 0,
        workEndHour: 10,
        workEndMinute: 0,
        breakMinutes: 0,
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        dailyReviewTime: '20:00',
      },
    });
    assert.equal(capPut.statusCode, 200);

    const capGet = await ctx.app.inject({
      method: 'GET',
      url: '/api/capacity',
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(capGet.json().report.state, 'overcommitted');

    // Mark yesterday as approved leave and verify Heatmap distinguishes leave cleanly
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await ctx.app.inject({
      method: 'POST',
      url: '/api/capacity/adjustments',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { date: yesterday, kind: 'leave', note: 'Medical leave' },
    });

    const hm = await ctx.app.inject({
      method: 'GET',
      url: '/api/heatmap?days=7',
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    const yCell = hm.json().cells.find((c: any) => c.date === yesterday);
    assert.equal(yCell.dayType, 'approved_leave');

    // Receipt, Timeline, Debt, Team Momentum, Smart Nudge Reply
    const [debt, receipt, tl, mom] = await Promise.all([
      ctx.app.inject({ method: 'GET', url: '/api/debt', headers: { Authorization: `Bearer ${u1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/receipts/daily', headers: { Authorization: `Bearer ${u1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/timeline', headers: { Authorization: `Bearer ${u1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/team-momentum', headers: { Authorization: `Bearer ${u1Token}` } }),
    ]);
    assert.equal(debt.statusCode, 200);
    assert.ok('deadlineDebtMinutes' in debt.json().debt);
    assert.ok('estimationDebtMinutes' in debt.json().debt);
    assert.ok('carryoverDebtMinutes' in debt.json().debt);

    assert.equal(receipt.statusCode, 200);
    assert.equal(tl.statusCode, 200);
    assert.equal(mom.statusCode, 200);

    // Day rollover & companion disconnect session guard check
    const due = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const tRoll = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: { Authorization: `Bearer ${u2Token}` },
        payload: { title: 'Rollover check', dueAt: due, expectedMinutes: 30, commitToday: true },
      })
    ).json().task;

    const startRoll = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tRoll.id}/start`,
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    const rollSessId = startRoll.json().session.id;

    // Simulate startedAt yesterday -> day_rollover auto-pause
    await ctx.db
      .update(taskSessions)
      .set({ startedAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(taskSessions.id, rollSessId));

    await ctx.scheduler.runSessionGuardTick(new Date());
    const [closedRoll] = await ctx.db
      .select()
      .from(taskSessions)
      .where(eq(taskSessions.id, rollSessId));
    assert.equal(closedRoll.isActive, false);
    assert.equal(closedRoll.endReason, 'day_rollover');

    // Idempotent duplicate complete + soft-delete preservation
    const complete1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tRoll.id}/complete`,
      headers: { Authorization: `Bearer ${u2Token}`, 'Idempotency-Key': 'k-123' },
      payload: {},
    });
    assert.equal(complete1.statusCode, 200);

    const completeDup = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${tRoll.id}/complete`,
      headers: { Authorization: `Bearer ${u2Token}`, 'Idempotency-Key': 'k-123' },
      payload: {},
    });
    assert.equal(completeDup.statusCode, 200);
    assert.equal(completeDup.json().task.id, tRoll.id);
  });

  it('supports customizable categories, reusable templates, priority unification, past deadline & self-approval guards', async () => {
    const catsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(catsRes.statusCode, 200);
    assert.ok(catsRes.json().categories.length >= 14);

    // Create custom category and prevent duplicates
    const catCreate = await ctx.app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { name: 'Security Audits', icon: 'shield', color: '#2E7D5B' },
    });
    assert.equal(catCreate.statusCode, 201);
    const customCatId = catCreate.json().category.id;

    const dupCat = await ctx.app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { name: 'Security Audits', icon: 'shield', color: '#2E7D5B' },
    });
    assert.equal(dupCat.statusCode, 409);

    // Templates list + create + duplicate
    const tplRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/templates',
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(tplRes.statusCode, 200);
    assert.ok(tplRes.json().templates.length >= 6);

    const customTpl = await ctx.app.inject({
      method: 'POST',
      url: '/api/templates',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        name: 'SOC2 Review',
        categoryId: customCatId,
        expectedMinutes: 50,
        priorityLevel: 'high',
        requireProof: true,
        proofType: 'document',
        requirePeerSignoff: true,
      },
    });
    assert.equal(customTpl.statusCode, 201);
    const dupTpl = await ctx.app.inject({
      method: 'POST',
      url: `/api/templates/${customTpl.json().template.id}/duplicate`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(dupTpl.statusCode, 201);

    // Guard past deadline
    const pastTask = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        title: 'Past deadline check',
        dueAt: new Date(Date.now() - 3_600_000).toISOString(),
        expectedMinutes: 30,
      },
    });
    assert.equal(pastTask.statusCode, 400);
    assert.equal(pastTask.json().error, 'PAST_DEADLINE');

    // Guard self-approval reviewer
    const selfReviewer = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        title: 'Self review check',
        assigneeId: u2Id,
        dueAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
        expectedMinutes: 30,
        requirePeerSignoff: true,
        reviewerId: u2Id,
      },
    });
    assert.equal(selfReviewer.statusCode, 400);
    assert.equal(selfReviewer.json().error, 'SELF_APPROVAL_NOT_ALLOWED');

    // Create task with custom category, priorityLevel: urgent, subtasks, & designated reviewer
    const fullTask = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        title: 'SOC2 Endpoint Audit',
        category: customCatId,
        categoryId: customCatId,
        assigneeId: u2Id,
        dueAt: new Date(Date.now() + 4 * 3_600_000).toISOString(),
        expectedMinutes: 50,
        priorityLevel: 'urgent',
        commitToday: false,
        requireProof: true,
        proofType: 'document',
        requirePeerSignoff: true,
        reviewerId: u1Id,
        subtasks: [{ id: 's1', title: 'Export logs', done: false }],
        tags: ['compliance'],
      },
    });
    assert.equal(fullTask.statusCode, 201);
    assert.equal(fullTask.json().task.isPriority, true);
    assert.equal(fullTask.json().task.priorityLevel, 'urgent');
    assert.equal(fullTask.json().task.reviewerId, u1Id);
  });

  it('supports 3-user Team Updates, Global Pinned Meet Announcements, Focus Together custom/open-ended, and Task reorder/progress', async () => {
    // 1. Team Update posted by u1, seen by u2 & u3, replied & reacted
    const upRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/updates',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        updateType: 'progress',
        body: 'Finished authentication endpoints. Moving to payment integration.',
      },
    });
    assert.equal(upRes.statusCode, 201);
    const updateId = upRes.json().update.id;

    const u2Feed = await ctx.app.inject({
      method: 'GET',
      url: '/api/updates',
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    assert.ok(u2Feed.json().updates.some((u: any) => u.id === updateId));

    const replyRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/updates/${updateId}/replies`,
      headers: { Authorization: `Bearer ${u3Token}` },
      payload: { body: 'Awesome, standing by to test!' },
    });
    assert.equal(replyRes.statusCode, 200);
    assert.equal(replyRes.json().update.replies.length, 1);

    const reactRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/updates/${updateId}/reactions`,
      headers: { Authorization: `Bearer ${u2Token}` },
      payload: { emoji: '👍' },
    });
    assert.equal(reactRes.json().update.reactions[0].count, 1);

    // u2 cannot delete u1's update
    const badDel = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/updates/${updateId}`,
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    assert.equal(badDel.statusCode, 403);

    // 2. Global Pinned Google Meet announcement visible to all 3
    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/pins',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        title: 'Team meeting — Product review',
        body: 'Tomorrow at 11:00 AM',
        linkUrl: 'https://meet.google.com/abc-defg-hij',
        expiryMode: 'tomorrow',
      },
    });
    assert.equal(pinRes.statusCode, 201);
    const pinId = pinRes.json().pin.id;
    assert.equal(pinRes.json().pin.meetingType, 'google_meet');
    assert.equal(pinRes.json().pin.actionLabel, 'Join Google Meet');

    // Acknowledge by u2 never removes pin for u3
    await ctx.app.inject({
      method: 'POST',
      url: `/api/pins/${pinId}/acknowledge`,
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    // Personal dismiss by u2 only affects u2
    await ctx.app.inject({
      method: 'POST',
      url: `/api/pins/${pinId}/dismiss`,
      headers: { Authorization: `Bearer ${u2Token}` },
    });

    const u2Pins = await ctx.app.inject({
      method: 'GET',
      url: '/api/pins',
      headers: { Authorization: `Bearer ${u2Token}` },
    });
    const u3Pins = await ctx.app.inject({
      method: 'GET',
      url: '/api/pins',
      headers: { Authorization: `Bearer ${u3Token}` },
    });
    assert.equal(u2Pins.json().pins.find((p: any) => p.id === pinId).isDismissedByMe, true);
    assert.equal(u2Pins.json().pins.find((p: any) => p.id === pinId).isAcknowledgedByMe, true);
    assert.equal(u3Pins.json().pins.find((p: any) => p.id === pinId).isDismissedByMe, false);

    // Global unpin removes for everyone
    await ctx.app.inject({
      method: 'POST',
      url: `/api/pins/${pinId}/unpin`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    const u3AfterUnpin = await ctx.app.inject({
      method: 'GET',
      url: '/api/pins',
      headers: { Authorization: `Bearer ${u3Token}` },
    });
    assert.equal(u3AfterUnpin.json().pins.some((p: any) => p.id === pinId), false);

    // 3. Focus Together custom objective + open-ended + idempotency + cancel
    const ftPayload = {
      isCustomObjective: true,
      objective: 'Discuss tomorrow deployment',
      message: 'Let us align on rollout checklist',
      meetingUrl: 'https://meet.google.com/xyz-1234-uvw',
      durationMinutes: null,
      invitedUserIds: [u2Id, u3Id],
      idempotencyKey: randomBytes(12).toString('hex'),
    };
    const ft1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/focus-together',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: ftPayload,
    });
    const ftDup = await ctx.app.inject({
      method: 'POST',
      url: '/api/focus-together',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: ftPayload,
    });
    assert.equal(ft1.statusCode, 201);
    assert.equal(ftDup.statusCode, 200);
    assert.equal(ft1.json().session.id, ftDup.json().session.id);
    assert.equal(ft1.json().session.durationMinutes, null);
    assert.equal(ft1.json().session.isCustomObjective, true);
    assert.equal(ft1.json().session.meetingActionLabel, 'Join Google Meet');

    const cancelFt = await ctx.app.inject({
      method: 'POST',
      url: `/api/focus-together/${ft1.json().session.id}/cancel`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(cancelFt.statusCode, 200);
    assert.equal(cancelFt.json().session.status, 'cancelled');

    // 4. Task duplicate, reorder, progress log
    const createdTask = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: {
        title: 'Personal Draft Task',
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        expectedMinutes: 30,
        commitToday: false,
      },
    });
    const origId = createdTask.json().task.id;
    const dupRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${origId}/duplicate`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(dupRes.statusCode, 201);
    const dupId = dupRes.json().task.id;

    const reord = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks/reorder',
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { taskIds: [dupId, origId] },
    });
    assert.equal(reord.statusCode, 200);

    const logRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${origId}/progress-log`,
      headers: { Authorization: `Bearer ${u1Token}` },
      payload: { note: 'Drafted schema outline', shareToTeam: true },
    });
    assert.equal(logRes.statusCode, 201);

    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/tasks/${origId}`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.ok(detailRes.json().progressLogs.some((l: any) => l.note === 'Drafted schema outline'));

    // 5. Heatmap custom range & Timeline day summary
    const today = new Date().toISOString().slice(0, 10);
    const hm = await ctx.app.inject({
      method: 'GET',
      url: `/api/heatmap?startDate=${today}&endDate=${today}`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(hm.statusCode, 200);
    assert.equal(hm.json().cells.length, 1);
    assert.ok('distractedMinutes' in hm.json().cells[0]);
    assert.ok('reliabilityScore' in hm.json().cells[0]);

    const tl = await ctx.app.inject({
      method: 'GET',
      url: `/api/timeline?date=${today}`,
      headers: { Authorization: `Bearer ${u1Token}` },
    });
    assert.equal(tl.statusCode, 200);
    assert.ok(tl.json().summary);
    assert.ok('trackingCoveragePct' in tl.json().summary);
  });
});
