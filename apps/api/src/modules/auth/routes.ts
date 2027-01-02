import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import {
  DESKTOP_HEARTBEAT_CONNECTED_SEC,
  EXTENSION_HEARTBEAT_CONNECTED_SEC,
  LandscapePreferencesSchema,
  LoginSchema,
  PairDeviceSchema,
  RegisterSchema,
  computeCompanionIntegrity,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  companionDevices,
  pairingCodes,
  taskSessions,
  users,
  workspaceInvites,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import {
  generateShortCode,
  generateToken,
  hashPassword,
  sha256Hex,
  signUserJwt,
  verifyPassword,
} from '../../lib/crypto.js';
import { SESSION_COOKIE_NAME } from '../../plugins/auth.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import { broadcastTrackingStatus, computeTeamTrackingStatus } from '../tracking/service.js';

const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const PAIR_RATE_WINDOW_MS = 15 * 60 * 1000;
const PAIR_MAX_ATTEMPTS = 12;
const pairAttempts = new Map<string, { count: number; resetAt: number }>();

function checkPairRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = pairAttempts.get(ip);
  if (!entry || entry.resetAt <= now) return { allowed: true };
  if (entry.count >= PAIR_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

function recordPairFailure(ip: string): void {
  const now = Date.now();
  const entry = pairAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    pairAttempts.set(ip, { count: 1, resetAt: now + PAIR_RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

export function registerAuthRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.post('/api/auth/register', async (request, reply) => {
    const parsed = RegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const { email, name, password, inviteCode, timezone } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    const codeHash = sha256Hex(inviteCode.trim().toUpperCase());

    const result = await db.transaction(async (tx) => {
      // Serialize signups so two valid codes cannot both claim the last seat.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731024)`);
      const [{ total }] = await tx.select({ total: count() }).from(users);
      if (total >= config.MAX_WORKSPACE_MEMBERS) {
        return { error: 'WORKSPACE_FULL' as const };
      }

      const [invite] = await tx
        .select()
        .from(workspaceInvites)
        .where(
          and(
            eq(workspaceInvites.codeHash, codeHash),
            isNull(workspaceInvites.usedBy),
            gt(workspaceInvites.expiresAt, new Date())
          )
        )
        .limit(1);

      if (!invite) {
        return { error: 'INVALID_INVITE' as const };
      }
      if (invite.email && invite.email.toLowerCase() !== normalizedEmail) {
        return { error: 'INVITE_EMAIL_MISMATCH' as const };
      }

      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing.length > 0) {
        return { error: 'EMAIL_EXISTS' as const };
      }

      const landscapeBySlot = ['sage_hills', 'apricot_mountains', 'lavender_valleys'] as const;
      const assignedLandscape = landscapeBySlot[total % landscapeBySlot.length];

      const [created] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          name,
          passwordHash: await hashPassword(password),
          timezone,
          landscapeTheme: assignedLandscape,
        })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          timezone: users.timezone,
          availabilityStatus: users.availabilityStatus,
          landscapeTheme: users.landscapeTheme,
          landscapeMode: users.landscapeMode,
          landscapeDayNightAuto: users.landscapeDayNightAuto,
        });

      await tx
        .update(workspaceInvites)
        .set({ usedBy: created.id })
        .where(eq(workspaceInvites.id, invite.id));

      return { user: created };
    });

    if ('error' in result && result.error) {
      const statusMap = {
        WORKSPACE_FULL: 403,
        INVALID_INVITE: 400,
        INVITE_EMAIL_MISMATCH: 403,
        EMAIL_EXISTS: 409,
      } as const;
      return reply.code(statusMap[result.error]).send({ error: result.error });
    }

    const token = await signUserJwt(
      { sub: result.user.id, email: result.user.email, name: result.user.name },
      config.JWT_SECRET
    );
    reply.setCookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: config.NODE_ENV === 'production',
      maxAge: 30 * 24 * 3600,
    });
    hub.emitWorkspace('member:joined', { user: result.user });
    return reply.code(201).send({ user: result.user, token });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as {
      username?: string;
      email?: string;
      password?: string;
      staySignedIn?: boolean;
    };
    const rawIdentifier =
      typeof body.username === 'string' && body.username.trim()
        ? body.username.trim()
        : typeof body.email === 'string' && body.email.trim()
          ? body.email.trim()
          : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const staySignedIn = body.staySignedIn !== false;

    if (!rawIdentifier || !password) {
      return reply.code(400).send({ error: 'CREDENTIALS_REQUIRED', message: 'Enter your username and password.' });
    }

    const rateKey = `${request.ip}:${rawIdentifier.toLowerCase()}`;
    const rate = checkLoginRateLimit(rateKey);
    if (!rate.allowed) {
      reply.header('Retry-After', String(rate.retryAfterSec ?? 60));
      return reply.code(429).send({
        error: 'TOO_MANY_ATTEMPTS',
        message: `Too many failed sign-in attempts. Wait ${Math.ceil((rate.retryAfterSec ?? 60) / 60)} min and try again.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.isArchived, false),
          or(
            sql`LOWER(${users.username}) = LOWER(${rawIdentifier})`,
            sql`LOWER(${users.email}) = LOWER(${rawIdentifier})`
          )
        )
      )
      .limit(1);

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      recordLoginFailure(rateKey);
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' });
    }

    clearLoginFailures(rateKey);

    const token = await signUserJwt(
      {
        sub: user.id,
        email: user.email,
        name: user.displayName || user.name,
        username: user.username,
        tokenVersion: user.tokenVersion,
      },
      config.JWT_SECRET,
      staySignedIn ? '30d' : '24h'
    );
    reply.setCookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: config.NODE_ENV === 'production',
      ...(staySignedIn ? { maxAge: 30 * 24 * 3600 } : {}),
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.displayName || user.name,
        displayName: user.displayName || user.name,
        avatarInitials: user.avatarInitials || (user.displayName || user.name).slice(0, 2).toUpperCase(),
        mustChangePassword: user.mustChangePassword,
        onboardingStep: user.onboardingStep,
        onboardingCompletedAt: user.onboardingCompletedAt,
        onboardingDismissedAt: user.onboardingDismissedAt,
        onboardingTrackingAckAt: user.onboardingTrackingAckAt,
        onboardingBrowser: user.onboardingBrowser,
        timezone: user.timezone,
        availabilityStatus: user.availabilityStatus,
        landscapeTheme: user.landscapeTheme,
        landscapeMode: user.landscapeMode,
        landscapeDayNightAuto: user.landscapeDayNightAuto,
      },
      token,
    };
  });

  app.post('/api/auth/change-password', { preHandler: authenticateRequest }, async (request, reply) => {
    const userId = request.authUser!.userId;
    if (request.authUser!.deviceId) {
      return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    }
    const body = (request.body ?? {}) as { currentPassword?: string; newPassword?: string };
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 10) {
      return reply.code(400).send({
        error: 'WEAK_PASSWORD',
        message: 'Choose a password with at least 10 characters.',
      });
    }

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      return reply.code(401).send({
        error: 'INVALID_CURRENT_PASSWORD',
        message: 'Your current password is incorrect.',
      });
    }
    if (currentPassword === newPassword) {
      return reply.code(400).send({
        error: 'PASSWORD_UNCHANGED',
        message: 'Choose a different password from your current temporary password.',
      });
    }

    const newHash = await hashPassword(newPassword);
    const [updated] = await db
      .update(users)
      .set({
        passwordHash: newHash,
        mustChangePassword: false,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, userId))
      .returning();

    const freshToken = await signUserJwt(
      {
        sub: updated.id,
        email: updated.email,
        name: updated.displayName || updated.name,
        username: updated.username,
        tokenVersion: updated.tokenVersion,
      },
      config.JWT_SECRET,
      '30d'
    );
    reply.setCookie(SESSION_COOKIE_NAME, freshToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: config.NODE_ENV === 'production',
      maxAge: 30 * 24 * 3600,
    });

    return { ok: true, token: freshToken, mustChangePassword: false };
  });

  app.post('/api/auth/logout-all', { preHandler: authenticateRequest }, async (request, reply) => {
    const userId = request.authUser!.userId;
    await db
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, userId));
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: authenticateRequest }, async (request) => {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        name: users.name,
        displayName: users.displayName,
        avatarInitials: users.avatarInitials,
        mustChangePassword: users.mustChangePassword,
        onboardingStep: users.onboardingStep,
        onboardingCompletedAt: users.onboardingCompletedAt,
        onboardingDismissedAt: users.onboardingDismissedAt,
        onboardingTrackingAckAt: users.onboardingTrackingAckAt,
        onboardingBrowser: users.onboardingBrowser,
        timezone: users.timezone,
        availabilityStatus: users.availabilityStatus,
        landscapeTheme: users.landscapeTheme,
        landscapeMode: users.landscapeMode,
        landscapeDayNightAuto: users.landscapeDayNightAuto,
        landscapeIntensity: users.landscapeIntensity,
        landscapeParticles: users.landscapeParticles,
        landscapeProductivityReactive: users.landscapeProductivityReactive,
      })
      .from(users)
      .where(eq(users.id, request.authUser!.userId))
      .limit(1);

    const peers = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        displayName: users.displayName,
        avatarInitials: users.avatarInitials,
        email: users.email,
        timezone: users.timezone,
        availabilityStatus: users.availabilityStatus,
        landscapeTheme: users.landscapeTheme,
        landscapeMode: users.landscapeMode,
        landscapeDayNightAuto: users.landscapeDayNightAuto,
      })
      .from(users)
      .where(eq(users.isArchived, false))
      .orderBy(users.createdAt);

    const statuses = await computeTeamTrackingStatus(db, peers.map((p) => p.id));
    const statusMap = new Map(statuses.map((s) => [s.userId, s]));

    return {
      user: user
        ? {
            ...user,
            name: user.displayName || user.name,
            avatarInitials: user.avatarInitials || (user.displayName || user.name).slice(0, 2).toUpperCase(),
            trackingStatus: statusMap.get(user.id) ?? null,
          }
        : null,
      members: peers.map((p) => ({
        ...p,
        name: p.displayName || p.name,
        avatarInitials: p.avatarInitials || (p.displayName || p.name).slice(0, 2).toUpperCase(),
        trackingStatus: statusMap.get(p.id) ?? null,
      })),
    };
  });

  app.patch('/api/auth/availability', { preHandler: authenticateRequest }, async (request, reply) => {
    const body = request.body as { availabilityStatus?: string };
    const allowed = new Set(['available', 'focusing', 'away', 'dnd']);
    if (!body?.availabilityStatus || !allowed.has(body.availabilityStatus)) {
      return reply.code(400).send({ error: 'INVALID_AVAILABILITY' });
    }
    const [updated] = await db
      .update(users)
      .set({ availabilityStatus: body.availabilityStatus })
      .where(eq(users.id, request.authUser!.userId))
      .returning({
        id: users.id,
        name: users.name,
        availabilityStatus: users.availabilityStatus,
      });
    hub.emitWorkspace('member:availability', { user: updated });
    return { user: updated };
  });

  app.patch('/api/auth/landscape', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = LandscapePreferencesSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const updates: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.theme) updates.landscapeTheme = parsed.data.theme;
    if (parsed.data.mode) updates.landscapeMode = parsed.data.mode;
    if (parsed.data.dayNightAuto !== undefined) {
      updates.landscapeDayNightAuto = parsed.data.dayNightAuto;
    }
    if (parsed.data.motionIntensity !== undefined) {
      updates.landscapeIntensity = parsed.data.motionIntensity;
    }
    if (parsed.data.particlesEnabled !== undefined) {
      updates.landscapeParticles = parsed.data.particlesEnabled;
    }
    if (parsed.data.productivityReactive !== undefined) {
      updates.landscapeProductivityReactive = parsed.data.productivityReactive;
    }
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, request.authUser!.userId))
      .returning({
        id: users.id,
        landscapeTheme: users.landscapeTheme,
        landscapeMode: users.landscapeMode,
        landscapeDayNightAuto: users.landscapeDayNightAuto,
        landscapeIntensity: users.landscapeIntensity,
        landscapeParticles: users.landscapeParticles,
        landscapeProductivityReactive: users.landscapeProductivityReactive,
      });
    hub.emitWorkspace('member:landscape', { user: updated });
    return { user: updated };
  });

  app.post('/api/auth/invites', { preHandler: authenticateRequest }, async (request, reply) => {
    const [{ total }] = await db.select({ total: count() }).from(users);
    if (total >= config.MAX_WORKSPACE_MEMBERS) {
      return reply.code(403).send({ error: 'WORKSPACE_FULL' });
    }
    const parsed = RegisterSchema.pick({ email: true }).partial().safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Enter a valid email address.' });
    }
    const body = parsed.data;
    const rawCode = generateShortCode(8);
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await db.insert(workspaceInvites).values({
      codeHash: sha256Hex(rawCode),
      email: body.email?.toLowerCase() ?? null,
      createdBy: request.authUser!.userId,
      expiresAt,
    });
    return reply.code(201).send({ inviteCode: rawCode, expiresAt: expiresAt.toISOString() });
  });

  app.post('/api/auth/pairing-code', { preHandler: authenticateRequest }, async (request, reply) => {
    const { userId, deviceId } = request.authUser!;
    if (deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const { deviceType } = (request.body ?? {}) as { deviceType?: unknown };
    if (deviceType !== undefined && deviceType !== 'tray' && deviceType !== 'extension') {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Choose Windows or Chromium.' });
    }
    const kind = deviceType === 'tray' || deviceType === 'extension' ? deviceType : null;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const result = await db.transaction(async (tx) => {
      // Serialize regeneration for a user's pairing codes.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const now = new Date();
      await tx.update(pairingCodes).set({ expiresAt: now }).where(and(
        eq(pairingCodes.userId, userId), isNull(pairingCodes.consumedAt), gt(pairingCodes.expiresAt, now),
        kind ? or(eq(pairingCodes.deviceType, kind), isNull(pairingCodes.deviceType)) : undefined,
      ));
      for (let attempt = 0; attempt < 4; attempt++) {
        const code = generateShortCode(6);
        const [row] = await tx.insert(pairingCodes).values({ userId, code, deviceType: kind, expiresAt })
          .onConflictDoNothing({ target: pairingCodes.code }).returning({ id: pairingCodes.id });
        if (row) {
          const publicServerUrl =
            process.env.PUBLIC_API_URL?.replace(/\/$/, '') ||
            `${request.protocol}://${request.hostname}:${config.API_PORT}`;
          return {
            id: row.id,
            code,
            deviceType: kind,
            expiresAt: expiresAt.toISOString(),
            serverUrl: publicServerUrl,
          };
        }
      }
      throw new Error('Unable to allocate a unique pairing code.');
    });
    return result;
  });

  app.get('/api/auth/pairing-code/:id', {
    preHandler: authenticateRequest,
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } },
  }, async (request, reply) => {
    if (request.authUser!.deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const { id } = request.params as { id: string };
    const [row] = await db.select({ expiresAt: pairingCodes.expiresAt, consumedAt: pairingCodes.consumedAt })
      .from(pairingCodes).where(and(eq(pairingCodes.id, id), eq(pairingCodes.userId, request.authUser!.userId)));
    if (!row) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Pairing code not found.' });
    return { status: row.consumedAt ? 'paired' : row.expiresAt <= new Date() ? 'expired' : 'waiting' };
  });

  app.post('/api/auth/pair', async (request, reply) => {
    const pairRate = checkPairRateLimit(request.ip);
    if (!pairRate.allowed) {
      reply.header('Retry-After', String(pairRate.retryAfterSec ?? 60));
      return reply.code(429).send({
        error: 'TOO_MANY_PAIR_ATTEMPTS',
        message: 'Too many invalid pairing attempts. Please wait and generate a fresh code.',
      });
    }
    const parsed = PairDeviceSchema.safeParse(request.body);
    if (!parsed.success) {
      recordPairFailure(request.ip);
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const code = parsed.data.code.toUpperCase();

    const paired = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(pairingCodes)
        .set({ consumedAt: new Date() })
        .where(and(
          eq(pairingCodes.code, code), isNull(pairingCodes.consumedAt),
          gt(pairingCodes.expiresAt, sql`now()`),
          or(isNull(pairingCodes.deviceType), eq(pairingCodes.deviceType, parsed.data.deviceType)),
        ))
        .returning({ userId: pairingCodes.userId });
      if (!row) return null;

      const rawDeviceToken = generateToken(32);
      const headerVer = request.headers['x-companion-version'];
      const bodyVer = (request.body as { companionVersion?: unknown } | undefined)?.companionVersion;
      const companionVersion =
        typeof bodyVer === 'string' && bodyVer.trim()
          ? bodyVer.trim().slice(0, 32)
          : typeof headerVer === 'string' && headerVer.trim()
            ? headerVer.trim().slice(0, 32)
            : null;
      const [device] = await tx
        .insert(companionDevices)
        .values({
          userId: row.userId,
          deviceType: parsed.data.deviceType,
          deviceName: parsed.data.deviceName,
          tokenHash: sha256Hex(rawDeviceToken),
          companionVersion,
        })
        .returning({
          id: companionDevices.id,
          deviceType: companionDevices.deviceType,
          deviceName: companionDevices.deviceName,
          companionVersion: companionDevices.companionVersion,
        });

      return { device, deviceToken: rawDeviceToken, userId: row.userId };
    });

    if (!paired) {
      recordPairFailure(request.ip);
      return reply.code(400).send({ error: 'INVALID_OR_EXPIRED_PAIRING_CODE', message: 'Invalid or expired pairing code. Generate a new code in Cadence.' });
    }
    pairAttempts.delete(request.ip);
    void broadcastTrackingStatus(db, hub, paired.userId).catch(() => {});
    return reply.code(201).send(paired);
  });

  const LATEST_DESKTOP_VERSION = '0.2.0';
  const LATEST_EXTENSION_VERSION = '0.2.0';

  app.get('/api/auth/devices', { preHandler: authenticateRequest }, async (request) => {
    const rawDevices = await db
      .select({
        id: companionDevices.id,
        deviceType: companionDevices.deviceType,
        deviceName: companionDevices.deviceName,
        companionVersion: companionDevices.companionVersion,
        lastSeenAt: companionDevices.lastSeenAt,
        revokedAt: companionDevices.revokedAt,
        createdAt: companionDevices.createdAt,
      })
      .from(companionDevices)
      .where(eq(companionDevices.userId, request.authUser!.userId))
      .orderBy(desc(companionDevices.createdAt));

    const nowMs = Date.now();
    const devices = rawDevices.map((d) => {
      const seenMs = d.lastSeenAt ? d.lastSeenAt.getTime() : 0;
      const ageSec = d.lastSeenAt ? Math.max(0, Math.floor((nowMs - seenMs) / 1000)) : null;
      const connectedLimit =
        d.deviceType === 'extension'
          ? EXTENSION_HEARTBEAT_CONNECTED_SEC
          : DESKTOP_HEARTBEAT_CONNECTED_SEC;
      const connectionState = d.revokedAt
        ? 'revoked'
        : ageSec !== null && ageSec <= connectedLimit
          ? 'connected'
          : ageSec !== null && ageSec <= 300
            ? 'stale'
            : 'disconnected';
      const latestVer =
        d.deviceType === 'extension' ? LATEST_EXTENSION_VERSION : LATEST_DESKTOP_VERSION;
      const updateAvailable =
        !d.revokedAt && Boolean(d.companionVersion ? d.companionVersion !== latestVer : true);
      return {
        ...d,
        connectionState,
        lastSeenAgoSec: ageSec,
        latestVersion: latestVer,
        updateAvailable,
      };
    });

    const activeTray = rawDevices.filter((d) => !d.revokedAt && d.deviceType === 'tray');
    const activeExt = rawDevices.filter((d) => !d.revokedAt && d.deviceType === 'extension');
    const latestTrayAt = activeTray.reduce<Date | null>(
      (best, d) => (d.lastSeenAt && (!best || d.lastSeenAt > best) ? d.lastSeenAt : best),
      null
    );
    const latestExtAt = activeExt.reduce<Date | null>(
      (best, d) => (d.lastSeenAt && (!best || d.lastSeenAt > best) ? d.lastSeenAt : best),
      null
    );

    const integrity = computeCompanionIntegrity({
      hasDesktopDevice: activeTray.length > 0,
      hasExtensionDevice: activeExt.length > 0,
      desktopLastSeenAt: latestTrayAt,
      extensionLastSeenAt: latestExtAt,
      nowMs,
    });

    return {
      devices,
      integrity,
      latestVersions: {
        desktop: LATEST_DESKTOP_VERSION,
        extension: LATEST_EXTENSION_VERSION,
      },
    };
  });

  app.post('/api/auth/diagnostics', { preHandler: authenticateRequest }, async (request) => {
    const startedMs = Date.now();
    const userId = request.authUser!.userId;
    const rawDevices = await db
      .select({
        id: companionDevices.id,
        deviceType: companionDevices.deviceType,
        deviceName: companionDevices.deviceName,
        companionVersion: companionDevices.companionVersion,
        lastSeenAt: companionDevices.lastSeenAt,
        revokedAt: companionDevices.revokedAt,
      })
      .from(companionDevices)
      .where(eq(companionDevices.userId, userId))
      .orderBy(desc(companionDevices.lastSeenAt));

    const [activeSession] = await db
      .select({
        id: taskSessions.id,
        taskId: taskSessions.taskId,
        startedAt: taskSessions.startedAt,
        lastHeartbeatAt: taskSessions.lastHeartbeatAt,
        liveAppName: taskSessions.liveAppName,
        liveDomain: taskSessions.liveDomain,
      })
      .from(taskSessions)
      .where(and(eq(taskSessions.userId, userId), eq(taskSessions.isActive, true)))
      .limit(1);

    const nowMs = Date.now();
    const activeTray = rawDevices.filter((d) => !d.revokedAt && d.deviceType === 'tray');
    const activeExt = rawDevices.filter((d) => !d.revokedAt && d.deviceType === 'extension');
    const latestTray = activeTray[0] ?? null;
    const latestExt = activeExt[0] ?? null;

    const toAge = (dt: Date | null | undefined) =>
      dt ? Math.max(0, Math.floor((nowMs - dt.getTime()) / 1000)) : null;

    const trayAge = toAge(latestTray?.lastSeenAt);
    const extAge = toAge(latestExt?.lastSeenAt);

    const trayStatus = !latestTray
      ? 'never_paired'
      : trayAge !== null && trayAge <= DESKTOP_HEARTBEAT_CONNECTED_SEC
        ? 'connected'
        : trayAge !== null && trayAge <= 300
          ? 'recently_connected'
          : 'disconnected';
    const extStatus = !latestExt
      ? 'never_paired'
      : extAge !== null && extAge <= EXTENSION_HEARTBEAT_CONNECTED_SEC
        ? 'connected'
        : extAge !== null && extAge <= 300
          ? 'recently_connected'
          : 'disconnected';

    const sessionState = activeSession
      ? 'active_tracking'
      : trayStatus === 'connected' || extStatus === 'connected'
        ? 'waiting_for_task'
        : 'idle_no_companion';

    const checks = [
      {
        id: 'backend',
        label: 'Backend API',
        status: 'ok' as const,
        detail: `Reachable (${Math.max(1, Date.now() - startedMs)} ms)`,
      },
      {
        id: 'auth',
        label: 'Account authentication',
        status: 'ok' as const,
        detail: `Signed in as ${request.authUser!.name}`,
      },
      {
        id: 'desktop',
        label: 'Windows Focus Island',
        status:
          trayStatus === 'connected'
            ? ('ok' as const)
            : trayStatus === 'recently_connected'
              ? ('warn' as const)
              : ('error' as const),
        detail: !latestTray
          ? 'Never paired — install Focus Island and enter a pairing code.'
          : trayStatus === 'connected'
            ? `Connected (${trayAge}s ago)${latestTray.companionVersion ? ` · v${latestTray.companionVersion}` : ''}`
            : trayStatus === 'recently_connected'
              ? `Recently connected (${trayAge}s ago) — check if running in tray.`
              : `Disconnected (${trayAge !== null ? `${Math.round(trayAge / 60)}m ago` : 'no heartbeat'})`,
        version: latestTray?.companionVersion ?? null,
        latestVersion: LATEST_DESKTOP_VERSION,
      },
      {
        id: 'extension',
        label: 'Chromium Extension',
        status:
          extStatus === 'connected'
            ? ('ok' as const)
            : extStatus === 'recently_connected'
              ? ('warn' as const)
              : ('error' as const),
        detail: !latestExt
          ? 'Never paired — load unpacked in Chrome, Edge, or Brave and enter a pairing code.'
          : extStatus === 'connected'
            ? `Connected (${extAge}s ago)${latestExt.companionVersion ? ` · v${latestExt.companionVersion}` : ''}`
            : extStatus === 'recently_connected'
              ? `Recently connected (${extAge}s ago) — browser alarm wakes every 30s.`
              : `Disconnected (${extAge !== null ? `${Math.round(extAge / 60)}m ago` : 'no heartbeat'})`,
        version: latestExt?.companionVersion ?? null,
        latestVersion: LATEST_EXTENSION_VERSION,
      },
      {
        id: 'session_sync',
        label: 'Activity session sync',
        status:
          sessionState === 'active_tracking' || sessionState === 'waiting_for_task'
            ? ('ok' as const)
            : ('warn' as const),
        detail:
          sessionState === 'active_tracking'
            ? `Tracking active task${activeSession?.liveAppName ? ` · ${activeSession.liveAppName}` : ''}${activeSession?.liveDomain ? ` (${activeSession.liveDomain})` : ''}`
            : sessionState === 'waiting_for_task'
              ? 'Connected — waiting for a task (no activity is sampled until you start one).'
              : 'Pair a companion and start a task to verify live telemetry.',
      },
    ];

    const recommendations: string[] = [];
    if (trayStatus === 'never_paired') {
      recommendations.push('Download Windows Focus Island installer, launch it, and enter a pairing code.');
    } else if (trayStatus === 'disconnected') {
      recommendations.push('Open Cadence Focus Island from Start Menu or system tray and click Sync.');
    } else if (latestTray?.companionVersion && latestTray.companionVersion !== LATEST_DESKTOP_VERSION) {
      recommendations.push(`Update Windows Focus Island from v${latestTray.companionVersion} to v${LATEST_DESKTOP_VERSION}.`);
    }
    if (extStatus === 'never_paired') {
      recommendations.push('Download the Chromium Extension ZIP, unzip it, load unpacked in chrome://extensions, edge://extensions, or brave://extensions, and pair it.');
    } else if (extStatus === 'disconnected') {
      recommendations.push('Open the Cadence Focus extension icon in your browser toolbar and click Sync now.');
    }

    return {
      checkedAt: new Date(nowMs).toISOString(),
      overall:
        trayStatus === 'connected' && extStatus === 'connected'
          ? 'ready'
          : trayStatus === 'connected' || extStatus === 'connected'
            ? 'partial'
            : 'disconnected',
      sessionState,
      checks,
      recommendations,
    };
  });

  app.delete('/api/auth/device', { preHandler: authenticateRequest }, async (request, reply) => {
    const { deviceId, userId } = request.authUser!;
    if (!deviceId) return reply.code(403).send({ error: 'COMPANION_SESSION_REQUIRED' });
    await db.update(companionDevices).set({ revokedAt: new Date() }).where(and(
      eq(companionDevices.id, deviceId), eq(companionDevices.userId, userId), isNull(companionDevices.revokedAt),
    ));
    return { ok: true };
  });

  app.delete('/api/auth/devices/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    if (request.authUser!.deviceId) return reply.code(403).send({ error: 'WEB_SESSION_REQUIRED' });
    const { id } = request.params as { id: string };
    const [revoked] = await db
      .update(companionDevices)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(companionDevices.id, id),
          eq(companionDevices.userId, request.authUser!.userId)
        )
      )
      .returning({ id: companionDevices.id });
    if (!revoked) return reply.code(404).send({ error: 'NOT_FOUND' });
    void broadcastTrackingStatus(db, hub, request.authUser!.userId).catch(() => {});
    return { ok: true };
  });
}
