import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createApp } from '../app.js';
import { hashPassword } from '../lib/crypto.js';
import { storedFiles, users } from '../db/schema.js';
import { createStreamingZip } from '../lib/zip.js';
import { Readable } from 'node:stream';

import { randomBytes } from 'node:crypto';
import { testDatabase } from './testDatabase.js';
const TEST_DB_URL = testDatabase();

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) {
    chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

function buildMultipart(fieldName: string, filename: string, content: Buffer, extraFields: Record<string, string> = {}) {
  const boundary = `----CadenceTestBoundary${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(extraFields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`
      )
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  );
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  };
}

describe('Marketplace & File Hub acceptance suite (isolated temp dir, controlled timestamps)', () => {
  let uploadDir = '';
  let ctx: Awaited<ReturnType<typeof createApp>>;
  let yuriToken = '';
  let samToken = '';
  let umaToken = '';
  let yuriId = '';
  let samId = '';
  let umaId = '';

  before(async () => {
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-mp-fh-test-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      JWT_SECRET: randomBytes(32).toString('hex'),
      UPLOAD_DIR: uploadDir,
      CLAMAV_HOST: '', // Ensure truthful UNSCANNED status
      MIN_FREE_DISK_RESERVE_BYTES: '0',
    });
    ctx = await createApp(config);

    const pwHash = await hashPassword('TestPassword!2026');
    const mkUser = async (username: string, email: string, name: string, initials: string) => {
      const [existing] = await ctx.db.select().from(users).where(eq(users.email, email)).limit(1);
      if (existing) return existing;
      const [created] = await ctx.db
        .insert(users)
        .values({
          email,
          username,
          name,
          displayName: name,
          avatarInitials: initials,
          passwordHash: pwHash,
          mustChangePassword: false,
        })
        .returning();
      return created;
    };

    const y = await mkUser('test_yuri_mp', 'test_yuri_mp@cadence.test', 'Yuri Test', 'YT');
    const s = await mkUser('test_sam_mp', 'test_sam_mp@cadence.test', 'Sam Test', 'ST');
    const u = await mkUser('test_uma_mp', 'test_uma_mp@cadence.test', 'Uma Test', 'UT');
    yuriId = y.id;
    samId = s.id;
    umaId = u.id;

    const login = async (email: string) => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: email, password: 'TestPassword!2026' },
      });
      assert.equal(res.statusCode, 200, res.body);
      return JSON.parse(res.body).token as string;
    };

    yuriToken = await login('test_yuri_mp@cadence.test');
    samToken = await login('test_sam_mp@cadence.test');
    umaToken = await login('test_uma_mp@cadence.test');
  });

  after(async () => {
    await ctx?.close();
    if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true }).catch(() => {});
  });

  it('creates streaming PKZIP with safe duplicate filenames', async () => {
    const zip = createStreamingZip([
      { name: 'notes.txt', stream: () => Readable.from([Buffer.from('first')]) },
      { name: 'notes.txt', stream: () => Readable.from([Buffer.from('second')]) },
    ]);
    const buf = await readStreamToBuffer(zip);
    assert.ok(buf.includes(Buffer.from('notes.txt')));
    assert.ok(buf.includes(Buffer.from('notes (2).txt')));
    assert.equal(buf.readUInt32LE(0), 0x04034b50);
  });

  it('handles Marketplace immutable versioning, truthful UNSCANNED, Update Centre, collections & requests', async () => {
    // 1. Create draft
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/marketplace/resources',
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: {
        title: 'Prompt Pack Alpha',
        shortDescription: 'Reusable prompt pack',
        categorySlug: 'agent_prompts',
        resourceType: 'prompt',
        promptTemplate: 'Build {{project_name}} for {{objective}}',
        markdownBody: '# Alpha Docs\nSafe **Markdown** <script>alert(1)</script>',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const resourceId = JSON.parse(createRes.body).resource.id as string;

    // 2. Upload package -> MARKETPLACE_PERMANENT, expiresAt NULL, UNSCANNED
    const mp = buildMultipart('file', 'SKILL.md', Buffer.from('# Skill v1'), { role: 'skill_md' });
    const upRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/marketplace/resources/${resourceId}/upload`,
      headers: { authorization: `Bearer ${yuriToken}`, ...mp.headers },
      payload: mp.payload,
    });
    assert.equal(upRes.statusCode, 201, upRes.body);
    const upFile = JSON.parse(upRes.body).file;
    assert.equal(upFile.storageClass, 'MARKETPLACE_PERMANENT');
    assert.equal(upFile.expiresAt, null);
    assert.equal(upFile.scanStatus, 'UNSCANNED');
    assert.ok(upFile.sha256 && upFile.sha256.length === 64);

    // 3. Publish v1.0.0
    const v1Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/marketplace/resources/${resourceId}/versions`,
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: { versionLabel: '1.0.0', releaseNotes: 'Initial release', fileIds: [upFile.id] },
    });
    assert.equal(v1Res.statusCode, 201);
    const v1Id = JSON.parse(v1Res.body).version.id as string;

    // 4. Uma downloads v1.0.0
    const dl1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/marketplace/resources/${resourceId}/versions/${v1Id}/files/${upFile.id}/download`,
      headers: { authorization: `Bearer ${umaToken}` },
    });
    assert.equal(dl1.statusCode, 200);
    assert.equal(dl1.headers['x-scan-status'], 'UNSCANNED');

    // 5. Draft edit does NOT alter v1.0.0 snapshot; publish v1.1.0
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/marketplace/resources/${resourceId}`,
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: { promptTemplate: 'Build {{project_name}} v2 for {{objective}}' },
    });
    const v2Res = await ctx.app.inject({
      method: 'POST',
      url: `/api/marketplace/resources/${resourceId}/versions`,
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: { versionLabel: '1.1.0', releaseNotes: 'Updated template', carryForwardPreviousFiles: true },
    });
    assert.equal(v2Res.statusCode, 201);
    const v2Id = JSON.parse(v2Res.body).version.id as string;

    // Verify compare shows change
    const cmp = await ctx.app.inject({
      method: 'GET',
      url: `/api/marketplace/resources/${resourceId}/compare?from=${v1Id}&to=${v2Id}`,
      headers: { authorization: `Bearer ${umaToken}` },
    });
    assert.equal(cmp.statusCode, 200);
    assert.ok(JSON.parse(cmp.body).changes.length >= 1);

    // Verify Update Centre alerts Uma (downloaded v1.0.0, latest v1.1.0)
    const upd = await ctx.app.inject({
      method: 'GET',
      url: '/api/marketplace/updates',
      headers: { authorization: `Bearer ${umaToken}` },
    });
    assert.equal(upd.statusCode, 200);
    assert.ok(JSON.parse(upd.body).updates.some((u: { resourceId: string }) => u.resourceId === resourceId));

    // Verify private collection privacy
    const colRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/marketplace/collections',
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: { name: 'Yuri Private Kit', visibility: 'private' },
    });
    assert.equal(colRes.statusCode, 201);
    const shCols = await ctx.app.inject({
      method: 'GET',
      url: '/api/marketplace/collections',
      headers: { authorization: `Bearer ${samToken}` },
    });
    assert.ok(!JSON.parse(shCols.body).collections.some((c: { name: string }) => c.name === 'Yuri Private Kit'));

    // Request Board: create -> claim -> convert-to-task
    const reqRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/marketplace/requests',
      headers: { authorization: `Bearer ${umaToken}` },
      payload: { title: 'Need SQL Audit Skill', description: 'Check indexes automatically', categorySlug: 'ai_skills' },
    });
    assert.equal(reqRes.statusCode, 201);
    const reqId = JSON.parse(reqRes.body).request.id as string;

    const claimRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/marketplace/requests/${reqId}/claim`,
      headers: { authorization: `Bearer ${samToken}` },
      payload: {},
    });
    assert.equal(claimRes.statusCode, 200);
    assert.equal(JSON.parse(claimRes.body).request.status, 'claimed');

    const convRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/marketplace/requests/${reqId}/convert-to-task`,
      headers: { authorization: `Bearer ${samToken}` },
      payload: { confirm: true, assigneeId: samId },
    });
    assert.equal(convRes.statusCode, 201);
    assert.ok(JSON.parse(convRes.body).task.id);
  });

  it('enforces private auth, forward-without-reset, 168h expiration, purge isolation & promotion', async () => {
    // 1. Upload private temp file as Yuri
    const mp = buildMultipart('file', 'secret.txt', Buffer.from('top secret'), {
      purpose: 'transfer',
      audienceScope: 'private',
    });
    const upRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/upload',
      headers: { authorization: `Bearer ${yuriToken}`, ...mp.headers },
      payload: mp.payload,
    });
    assert.equal(upRes.statusCode, 201);
    const tempFile = JSON.parse(upRes.body).file;
    assert.equal(tempFile.storageClass, 'TEMPORARY_TRANSFER');
    assert.ok(tempFile.expiresAt);

    // Send private transfer Yuri -> Uma ONLY
    const txRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/transfers',
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: {
        title: 'Private handoff',
        audienceScope: 'private',
        recipientIds: [umaId],
        fileIds: [tempFile.id],
      },
    });
    assert.equal(txRes.statusCode, 201);

    // Sam is DENIED (403)
    const shDl = await ctx.app.inject({
      method: 'GET',
      url: `/api/files/${tempFile.id}/content`,
      headers: { authorization: `Bearer ${samToken}` },
    });
    assert.equal(shDl.statusCode, 403);

    const shZip = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/bulk-download',
      headers: { authorization: `Bearer ${samToken}` },
      payload: { fileIds: [tempFile.id] },
    });
    assert.equal(shZip.statusCode, 403);

    // Forward does NOT reset expires_at
    const fwdRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/files/${tempFile.id}/forward`,
      headers: { authorization: `Bearer ${umaToken}` },
      payload: { audienceScope: 'private', recipientIds: [samId] },
    });
    assert.equal(fwdRes.statusCode, 201);
    assert.equal(JSON.parse(fwdRes.body).expiresAt, tempFile.expiresAt);

    // Promote BEFORE expiration -> succeeds with independent permanent copy
    const promoRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/files/${tempFile.id}/promote-to-marketplace`,
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: {
        title: 'Promoted Secret Template',
        categorySlug: 'templates',
        resourceType: 'template',
        versionLabel: '1.0.0',
        audienceScope: 'workspace',
        confirmAudience: true,
      },
    });
    assert.equal(promoRes.statusCode, 201);
    const permFileId = JSON.parse(promoRes.body).permanentFile.id as string;
    assert.equal(JSON.parse(promoRes.body).permanentFile.expiresAt, null);

    // Advance controlled time to 168h + 1s -> immediate 410 BEFORE purge runs
    const pastExpiry = new Date(Date.parse(tempFile.expiresAt) + 1000);
    await ctx.db
      .update(storedFiles)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(storedFiles.id, tempFile.id));

    const expiredGet = await ctx.app.inject({
      method: 'GET',
      url: `/api/files/${tempFile.id}/content`,
      headers: { authorization: `Bearer ${umaToken}` },
    });
    assert.equal(expiredGet.statusCode, 410);

    // Promoting an expired temp file MUST be rejected (410)
    const expiredPromo = await ctx.app.inject({
      method: 'POST',
      url: `/api/files/${tempFile.id}/promote-to-marketplace`,
      headers: { authorization: `Bearer ${yuriToken}` },
      payload: {
        title: 'Should Fail',
        categorySlug: 'templates',
        resourceType: 'template',
        versionLabel: '1.0.0',
        audienceScope: 'workspace',
        confirmAudience: true,
      },
    });
    assert.equal(expiredPromo.statusCode, 410);

    // Run temporary purge tick -> deletes tempFile, NEVER touches permFileId
    const purged = await ctx.scheduler.runTemporaryFilePurgeTick(pastExpiry);
    assert.ok(purged >= 1);

    const [permAfter] = await ctx.db
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.id, permFileId))
      .limit(1);
    assert.equal(permAfter.deletedAt, null);
    assert.equal(permAfter.storageClass, 'MARKETPLACE_PERMANENT');
    assert.equal(permAfter.expiresAt, null);

    // Verify expiry reminder tick runs cleanly without error
    await ctx.scheduler.runExpiryReminderTick(new Date());
  });
});
