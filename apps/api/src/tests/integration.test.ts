import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createApp } from '../app.js';
import { bootstrapWorkspace } from '../db/seed.js';
import { storedFiles } from '../db/schema.js';

import { randomBytes } from 'node:crypto';
import { testDatabase } from './testDatabase.js';
const TEST_DB_URL = testDatabase();

describe('Backend API Integration Suite', () => {
  let ctx: Awaited<ReturnType<typeof createApp>>;
  let tempUploadDir: string;
  let user1Token = '';
  let user2Token = '';
  let user3Token = '';
  let user1Id = '';
  let user2Id = '';
  let user3Id = '';
  let inviteCodes: string[] = [];

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-uploads-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      UPLOAD_DIR: tempUploadDir,
      JWT_SECRET: randomBytes(32).toString('hex'),
      DAILY_COMMIT_CAP: '5',
      MAX_WORKSPACE_MEMBERS: '4',
      REPORT_TTL_DAYS: '7',
    });

    ctx = await createApp(config);

    // Reset all tables cleanly for deterministic test runs
    await ctx.pool.query(`
      TRUNCATE TABLE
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
      email: 'aryan@example.com',
      name: 'Aryan',
      password: 'Password123!',
    });
    inviteCodes = boot.inviteCodes;
    assert.equal(boot.adminCreated, true);
    assert.equal(inviteCodes.length, 2);
  });

  after(async () => {
    await ctx.close();
    await fs.rm(tempUploadDir, { recursive: true, force: true });
  });

  it('1. enforces invite-only registration and configured workspace capacity', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'aryan@example.com', password: 'Password123!' },
    });
    assert.equal(loginRes.statusCode, 200);
    const loginBody = loginRes.json();
    user1Token = loginBody.token;
    user1Id = loginBody.user.id;

    const reg2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'riya@example.com',
        name: 'Riya',
        password: 'Password123!',
        inviteCode: inviteCodes[0],
        timezone: 'Asia/Kolkata',
      },
    });
    assert.equal(reg2.statusCode, 201);
    user2Token = reg2.json().token;
    user2Id = reg2.json().user.id;

    const reg3 = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'kabir@example.com',
        name: 'Kabir',
        password: 'Password123!',
        inviteCode: inviteCodes[1],
        timezone: 'UTC',
      },
    });
    assert.equal(reg3.statusCode, 201);
    user3Token = reg3.json().token;
    user3Id = reg3.json().user.id;

    const codes = await Promise.all(['four', 'five'].map(async (name) => {
      const email = name + '@example.com';
      const invite = await ctx.app.inject({
        method: 'POST', url: '/api/auth/invites',
        headers: { Authorization: `Bearer ${user1Token}` }, payload: { email },
      });
      assert.equal(invite.statusCode, 201);
      return { email, name, inviteCode: invite.json().inviteCode, password: 'Password123!' };
    }));
    const mismatch = await ctx.app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { ...codes[0], email: 'different@example.com' },
    });
    assert.equal(mismatch.statusCode, 403);
    assert.equal(mismatch.json().error, 'INVITE_EMAIL_MISMATCH');

    const attempts = await Promise.all(codes.map((payload) => ctx.app.inject({
      method: 'POST', url: '/api/auth/register', payload,
    })));
    assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [201, 403]);
    assert.equal(attempts.find((r) => r.statusCode === 403)!.json().error, 'WORKSPACE_FULL');

    const overflowInvite = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/invites',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {},
    });
    assert.equal(overflowInvite.statusCode, 403);
    assert.equal(overflowInvite.json().error, 'WORKSPACE_FULL');
  });

  it('2. pairs companion device and verifies device token auth + revocation', async () => {
    const codeRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pairing-code',
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(codeRes.statusCode, 200);
    const { code } = codeRes.json();

    const pairRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pair',
      payload: { code, deviceType: 'tray', deviceName: 'Aryan-Laptop' },
    });
    assert.equal(pairRes.statusCode, 201);
    const { deviceToken, device } = pairRes.json();

    const meWithDevice = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'X-Device-Token': deviceToken },
    });
    assert.equal(meWithDevice.statusCode, 200);
    assert.equal(meWithDevice.json().user.id, user1Id);

    const devicesList = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/devices',
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(devicesList.statusCode, 200);
    const listed = devicesList.json().devices.find((d: any) => d.id === device.id);
    assert.equal(listed.connectionState, 'connected');

    const dlStatus = await ctx.app.inject({
      method: 'GET',
      url: '/api/downloads/status',
    });
    assert.equal(dlStatus.statusCode, 200);
    assert.equal(dlStatus.json().extensionAvailable, true);

    const dlExt = await ctx.app.inject({
      method: 'GET',
      url: '/api/downloads/extension',
    });
    assert.equal(dlExt.statusCode, 200);
    assert.equal(dlExt.rawPayload.slice(0, 2).toString('utf8'), 'PK');
    assert.ok(dlExt.rawPayload.includes('manifest.json'));
    assert.ok(dlExt.rawPayload.includes('background.js'));

    const revokeRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/auth/devices/${device.id}`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(revokeRes.statusCode, 200);

    const meAfterRevoke = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'X-Device-Token': deviceToken },
    });
    assert.equal(meAfterRevoke.statusCode, 401);
  });

  it('3. enforces Daily Lock-In cap (5), priority toggle, and multi-day Continue Progress', async () => {
    const futureDue = new Date(Date.now() + 4 * 3600_000).toISOString();
    const taskIds: string[] = [];

    for (let i = 1; i <= 6; i++) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: { Authorization: `Bearer ${user1Token}` },
        payload: {
          title: `Committed Task ${i}`,
          dueAt: futureDue,
          expectedMinutes: 45,
          commitToday: true,
        },
      });
      if (i <= 5) {
        assert.equal(res.statusCode, 201);
        taskIds.push(res.json().task.id);
      } else {
        assert.equal(res.statusCode, 409);
        assert.equal(res.json().error, 'DAILY_COMMIT_CAP_REACHED');
      }
    }

    // Priority toggle on task 1
    const prioRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/tasks/${taskIds[0]}/priority`,
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: { isPriority: true },
    });
    assert.equal(prioRes.statusCode, 200);
    assert.equal(prioRes.json().task.isPriority, true);

    // Start task 1
    const start1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskIds[0]}/start`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(start1.statusCode, 200);
    const session1Id = start1.json().session.id;
    assert.equal(start1.json().session.focusScore, null); // Never defaults to 100 before telemetry

    // Unverified session must NOT give user 100% focus or higher receipt score than zero
    const zeroReceipt = await ctx.app.inject({
      method: 'GET',
      url: '/api/receipts/daily',
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(zeroReceipt.statusCode, 200);
    assert.equal(zeroReceipt.json().receipt.focusPct, null);
    assert.equal(zeroReceipt.json().receipt.focusStatus, 'insufficient_data');

    // Cannot start task 2 while task 1 is active
    const start2 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskIds[1]}/start`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(start2.statusCode, 409);
    assert.equal(start2.json().error, 'ANOTHER_TASK_ACTIVE');

    // Browser foreground without extension MUST classify as unverified (not neutral 70%)
    const now = Date.now();
    const unverifiedBrowser = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {
        sessionId: session1Id,
        source: 'tray',
        intervals: [
          {
            startedAt: new Date(now - 90_000).toISOString(),
            endedAt: new Date(now - 61_000).toISOString(),
            appName: 'chrome.exe',
            windowTitle: 'Ignored Private Title',
            isIdle: false,
            inputEntropyScore: 0.72,
          },
        ],
      },
    });
    assert.equal(unverifiedBrowser.statusCode, 200);
    assert.equal(unverifiedBrowser.json().session.liveVerdict, 'unverified');
    assert.equal(unverifiedBrowser.json().focusScore, null);
    assert.equal(unverifiedBrowser.json().focusStatus, 'unverified');
    assert.equal(unverifiedBrowser.json().trackingMetrics.unverifiedLoggedSec, 29);

    // Submit telemetry batch: VS Code foreground + YouTube background audio
    const batchRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {
        sessionId: session1Id,
        source: 'tray',
        intervals: [
          {
            startedAt: new Date(now - 60_000).toISOString(),
            endedAt: new Date(now - 1_000).toISOString(),
            appName: 'Code.exe',
            isIdle: false,
            inputEntropyScore: 0.85,
            browserActiveDomain: 'youtube.com',
            browserHasFocus: false,
          },
        ],
      },
    });
    assert.equal(batchRes.statusCode, 200);
    // 59s productive / (59s productive + 29s unverified) = 67%, NOT 100%
    assert.equal(batchRes.json().focusScore, 67);
    assert.equal(batchRes.json().trackingCoveragePct, 67);
    assert.equal(batchRes.json().session.liveIsBackgroundAudio, true);
    const firstFocused = batchRes.json().session.focusedSeconds;

    // Duplicate/overlapping tray batch + concurrent extension batch must NOT double-count seconds
    const overlapTray = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {
        sessionId: session1Id,
        source: 'tray',
        intervals: [
          {
            startedAt: new Date(now - 30_000).toISOString(),
            endedAt: new Date(now - 1_000).toISOString(),
            appName: 'Code.exe',
            isIdle: false,
            inputEntropyScore: 0.85,
          },
        ],
      },
    });
    assert.equal(overlapTray.statusCode, 200);
    assert.equal(overlapTray.json().acceptedIntervals, 0);
    assert.equal(overlapTray.json().session.focusedSeconds, firstFocused);

    const concurrentExt = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {
        sessionId: session1Id,
        source: 'extension',
        intervals: [
          {
            startedAt: new Date(now - 12_000).toISOString(),
            endedAt: new Date(now).toISOString(),
            appName: 'chrome',
            domain: 'youtube.com',
            browserActiveDomain: 'youtube.com',
            browserHasFocus: false,
            isIdle: false,
            inputEntropyScore: 0.65,
          },
        ],
      },
    });
    assert.equal(concurrentExt.statusCode, 200);
    assert.equal(concurrentExt.json().session.focusedSeconds, firstFocused);
    assert.equal(concurrentExt.json().session.liveDomain, 'youtube.com');

    // Pause task 1 -> requires Continue Progress next time
    const pause1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskIds[0]}/pause`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(pause1.statusCode, 200);
    assert.equal(pause1.json().task.needsContinueProgress, true);

    const retryStart = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskIds[0]}/start`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(retryStart.statusCode, 409);
    assert.equal(retryStart.json().error, 'REQUIRES_CONTINUE_PROGRESS');

    const cont1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskIds[0]}/continue`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(cont1.statusCode, 200);
    assert.equal(cont1.json().task.status, 'in_progress');
  });

  it('4. enforces No Silent Rescheduling (1st reason, 2nd+ peer approval) and Proof + Sign-off', async () => {
    const due1 = new Date(Date.now() + 3 * 3600_000).toISOString();
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: {
        title: 'Build Payment Webhook',
        assigneeId: user2Id,
        dueAt: due1,
        expectedMinutes: 90,
        commitToday: true,
        requireProof: true,
        requirePeerSignoff: true,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const taskId = createRes.json().task.id;

    // 1st reschedule: requires reason
    const badSlip = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/reschedule`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: { newDueAt: new Date(Date.now() + 5 * 3600_000).toISOString(), reason: '' },
    });
    assert.equal(badSlip.statusCode, 400);

    const slip1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/reschedule`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: {
        newDueAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
        reason: 'Waiting on sandbox API keys',
      },
    });
    assert.equal(slip1.statusCode, 201);
    assert.equal(slip1.json().reschedule.approvalStatus, 'auto_approved');
    assert.equal(slip1.json().task.slipCount, 1);

    // 2nd reschedule: requires peer approval, due_at stays unchanged until approved
    const secondNewDue = new Date(Date.now() + 8 * 3600_000).toISOString();
    const slip2 = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/reschedule`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: {
        newDueAt: secondNewDue,
        reason: 'Need extra integration testing',
      },
    });
    assert.equal(slip2.statusCode, 201);
    assert.equal(slip2.json().reschedule.approvalStatus, 'pending_peer');
    assert.equal(slip2.json().task.slipCount, 1);

    // Self approval blocked
    const selfApprove = await ctx.app.inject({
      method: 'POST',
      url: `/api/reschedules/${slip2.json().reschedule.id}/review`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: { decision: 'approve' },
    });
    assert.equal(selfApprove.statusCode, 403);

    // Teammate (user1) approves
    const peerApprove = await ctx.app.inject({
      method: 'POST',
      url: `/api/reschedules/${slip2.json().reschedule.id}/review`,
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: { decision: 'approve' },
    });
    assert.equal(peerApprove.statusCode, 200);
    assert.equal(peerApprove.json().task.slipCount, 2);

    // Proof required check on complete
    const noProofComplete = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/complete`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: {},
    });
    assert.equal(noProofComplete.statusCode, 400);
    assert.equal(noProofComplete.json().error, 'PROOF_REQUIRED');

    const withProof = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/complete`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: { proofUrl: 'https://github.com/org/repo/pull/42', proofNote: 'Tests green' },
    });
    assert.equal(withProof.statusCode, 200);
    assert.equal(withProof.json().task.status, 'pending_signoff');

    // Self sign-off blocked, peer sign-off succeeds
    const selfSignOff = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/sign-off`,
      headers: { Authorization: `Bearer ${user2Token}` },
      payload: { decision: 'approve' },
    });
    assert.equal(selfSignOff.statusCode, 403);

    const peerSignOff = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/sign-off`,
      headers: { Authorization: `Bearer ${user1Token}` },
      payload: { decision: 'approve' },
    });
    assert.equal(peerSignOff.statusCode, 200);
    assert.equal(peerSignOff.json().task.status, 'done');
  });

  it('5. isolates targeted reports (B -> A hidden from C) and purges files after 7 days', async () => {
    const boundary = '----TrackerTestBoundary12345';
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="title"',
      '',
      'Payment Audit Report',
      `--${boundary}`,
      `Content-Disposition: form-data; name="recipientId"`,
      '',
      user1Id,
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="audit.txt"',
      'Content-Type: text/plain',
      '',
      'Confidential audit payload',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/reports',
      headers: {
        Authorization: `Bearer ${user2Token}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assert.equal(uploadRes.statusCode, 201);
    const { report, file } = uploadRes.json();
    assert.equal(report.recipientId, user1Id);

    // User 1 (recipient) can list and download
    const dl1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/reports/${report.id}/download`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(dl1.statusCode, 200);
    assert.equal(dl1.body, 'Confidential audit payload');

    // User 3 (not sender or recipient) is forbidden
    const dl3 = await ctx.app.inject({
      method: 'GET',
      url: `/api/reports/${report.id}/download`,
      headers: { Authorization: `Bearer ${user3Token}` },
    });
    assert.equal(dl3.statusCode, 403);

    const list3 = await ctx.app.inject({
      method: 'GET',
      url: '/api/reports',
      headers: { Authorization: `Bearer ${user3Token}` },
    });
    assert.equal(list3.json().reports.length, 0);

    // Run 7-day purge 8 days in the future -> deletes disk file & returns 410 Gone
    const eightDaysFuture = new Date(Date.now() + 8 * 24 * 3600_000);
    const purged = await ctx.scheduler.runReportPurgeTick(eightDaysFuture);
    assert.equal(purged, 1);

    const [dbFile] = await ctx.db
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.id, file.id));
    assert.ok(dbFile.deletedAt);

    const dlExpired = await ctx.app.inject({
      method: 'GET',
      url: `/api/reports/${report.id}/download`,
      headers: { Authorization: `Bearer ${user1Token}` },
    });
    assert.equal(dlExpired.statusCode, 410);
    assert.equal(dlExpired.json().error, 'REPORT_EXPIRED');
  });

  it('6. returns board, leaderboard, persistent inbox, and retrospective cleanly', async () => {
    const [board, lb, retro, inbox] = await Promise.all([
      ctx.app.inject({ method: 'GET', url: '/api/board', headers: { Authorization: `Bearer ${user1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/leaderboard', headers: { Authorization: `Bearer ${user1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/retrospective/weekly', headers: { Authorization: `Bearer ${user1Token}` } }),
      ctx.app.inject({ method: 'GET', url: '/api/notifications/inbox', headers: { Authorization: `Bearer ${user1Token}` } }),
    ]);

    assert.equal(board.statusCode, 200);
    assert.equal(board.json().columns.length, 4);
    assert.ok(board.json().serverTime);

    assert.equal(lb.statusCode, 200);
    assert.equal(lb.json().leaderboard.length, 4);

    assert.equal(retro.statusCode, 200);
    assert.equal(retro.json().memberSummaries.length, 4);

    assert.equal(inbox.statusCode, 200);
    assert.ok(inbox.json().items.length > 0);
  });

  it('7. isolates multi-browser extension attribution (never leaks Edge domain to Brave or Chrome)', async () => {
    const taskRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        title: 'Multi-Browser Isolation Verification',
        dueAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
        expectedMinutes: 30,
        commitToday: true,
      },
    });
    assert.equal(taskRes.statusCode, 201);
    const taskId = taskRes.json().task.id;

    const startRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/start`,
      headers: { Authorization: `Bearer ${user3Token}` },
    });
    assert.equal(startRes.statusCode, 200);
    const sessionId = startRes.json().session.id;

    const baseMs = Date.now() - 120_000;
    const t = (offsetSec: number) => new Date(baseMs + offsetSec * 1000).toISOString();

    // 1. Edge extension reports foreground youtube.com
    const edgeExt = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        sessionId,
        source: 'extension',
        intervals: [
          {
            startedAt: t(0),
            endedAt: t(10),
            appName: 'msedge',
            domain: 'youtube.com',
            browserActiveDomain: 'youtube.com',
            browserHasFocus: true,
            browserAudibleDomain: 'youtube.com',
            isIdle: false,
            inputEntropyScore: 0.9,
          },
        ],
      },
    });
    assert.equal(edgeExt.statusCode, 200);

    // 2. Desktop tray reports BRAVE foreground (no Brave extension paired!)
    // MUST be classified 'unverified' / 'extension_missing' with domain=null (NOT Edge's youtube.com!)
    const braveTray = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        sessionId,
        source: 'tray',
        intervals: [
          {
            startedAt: t(10),
            endedAt: t(30),
            appName: 'brave.exe',
            isIdle: false,
            inputEntropyScore: 0.9,
          },
        ],
      },
    });
    assert.equal(braveTray.statusCode, 200);
    assert.equal(braveTray.json().session.liveDomain, null);
    assert.equal(braveTray.json().session.liveVerdict, 'unverified');

    // 3. Chrome extension reports github.com focused while Edge stays unfocused playing youtube.com audio
    await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        sessionId,
        source: 'extension',
        intervals: [
          {
            startedAt: t(30),
            endedAt: t(40),
            appName: 'chrome',
            domain: 'github.com',
            browserActiveDomain: 'github.com',
            browserHasFocus: true,
            browserAudibleDomain: null,
            isIdle: false,
            inputEntropyScore: 0.9,
          },
        ],
      },
    });

    // 4. Desktop tray reports CHROME foreground -> MUST get github.com (productive), NOT Edge's youtube.com!
    const chromeTray = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        sessionId,
        source: 'tray',
        intervals: [
          {
            startedAt: t(40),
            endedAt: t(60),
            appName: 'chrome.exe',
            isIdle: false,
            inputEntropyScore: 0.9,
          },
        ],
      },
    });
    assert.equal(chromeTray.statusCode, 200);
    assert.equal(chromeTray.json().session.liveDomain, 'github.com');
    assert.equal(chromeTray.json().session.liveVerdict, 'productive');

    // 5. Desktop tray reports Code.exe foreground while Edge still has audible youtube.com -> productive + background audio!
    const codeTray = await ctx.app.inject({
      method: 'POST',
      url: '/api/telemetry/batch',
      headers: { Authorization: `Bearer ${user3Token}` },
      payload: {
        sessionId,
        source: 'tray',
        intervals: [
          {
            startedAt: t(60),
            endedAt: t(80),
            appName: 'Code.exe',
            isIdle: false,
            inputEntropyScore: 0.9,
          },
        ],
      },
    });
    assert.equal(codeTray.statusCode, 200);
    assert.equal(codeTray.json().session.liveVerdict, 'productive');
    assert.equal(codeTray.json().session.liveIsBackgroundAudio, true);
    assert.equal(codeTray.json().session.liveDomain, 'youtube.com');

    await ctx.app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/pause`,
      headers: { Authorization: `Bearer ${user3Token}` },
    });
  });
});
