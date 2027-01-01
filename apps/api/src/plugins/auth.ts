import type { FastifyRequest, FastifyReply } from 'fastify';
import { eq, isNull, and } from 'drizzle-orm';
import type { Database } from '../db/index.js';
import { companionDevices, users } from '../db/schema.js';
import { sha256Hex, verifyUserJwt } from '../lib/crypto.js';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  username?: string | null;
  deviceId?: string;
  deviceType?: 'tray' | 'extension';
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthContext;
  }
}

export const SESSION_COOKIE_NAME = 'tracker_session';

export function buildAuthHelpers(db: Database, jwtSecret: string) {
  async function authenticateRequest(request: FastifyRequest, reply: FastifyReply) {
    // 1. Check Companion Device Token first when explicitly supplied via X-Device-Token
    //    so companion heartbeats always update lastSeenAt even inside browser contexts carrying web cookies.
    const deviceHeader = request.headers['x-device-token'];
    const authHeader = request.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const explicitDeviceToken =
      typeof deviceHeader === 'string' && deviceHeader.trim() ? deviceHeader.trim() : undefined;

    if (explicitDeviceToken) {
      const tokenHash = sha256Hex(explicitDeviceToken);
      const [row] = await db
        .select({
          deviceId: companionDevices.id,
          deviceType: companionDevices.deviceType,
          userId: users.id,
          email: users.email,
          name: users.name,
        })
        .from(companionDevices)
        .innerJoin(users, eq(companionDevices.userId, users.id))
        .where(and(eq(companionDevices.tokenHash, tokenHash), isNull(companionDevices.revokedAt)))
        .limit(1);

      if (row) {
        const rawVersion = request.headers['x-companion-version'];
        const versionStr =
          typeof rawVersion === 'string' && rawVersion.trim()
            ? rawVersion.trim().slice(0, 32)
            : undefined;
        await db
          .update(companionDevices)
          .set(
            versionStr
              ? { lastSeenAt: new Date(), companionVersion: versionStr }
              : { lastSeenAt: new Date() }
          )
          .where(eq(companionDevices.id, row.deviceId));
        request.authUser = {
          userId: row.userId,
          email: row.email,
          name: row.name,
          deviceId: row.deviceId,
          deviceType: row.deviceType as 'tray' | 'extension',
        };
        return;
      }
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Invalid or revoked device token' });
    }

    // 2. Check cookie or Bearer JWT
    const cookieToken = request.cookies?.[SESSION_COOKIE_NAME];
    const token = cookieToken || bearer;

    if (token) {
      const jwtClaims = await verifyUserJwt(token, jwtSecret);
      if (jwtClaims) {
        const [user] = await db
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            username: users.username,
            tokenVersion: users.tokenVersion,
            isArchived: users.isArchived,
          })
          .from(users)
          .where(eq(users.id, jwtClaims.sub))
          .limit(1);
        if (user && !user.isArchived && user.tokenVersion === (jwtClaims.tokenVersion ?? 1)) {
          request.authUser = {
            userId: user.id,
            email: user.email,
            name: user.name,
            username: user.username,
          };
          return;
        }
      }
    }

    // 3. Fallback: check Bearer token as companion device token
    if (bearer) {
      const tokenHash = sha256Hex(bearer);
      const [row] = await db
        .select({
          deviceId: companionDevices.id,
          deviceType: companionDevices.deviceType,
          userId: users.id,
          email: users.email,
          name: users.name,
        })
        .from(companionDevices)
        .innerJoin(users, eq(companionDevices.userId, users.id))
        .where(and(eq(companionDevices.tokenHash, tokenHash), isNull(companionDevices.revokedAt)))
        .limit(1);

      if (row) {
        const rawVersion = request.headers['x-companion-version'];
        const versionStr =
          typeof rawVersion === 'string' && rawVersion.trim()
            ? rawVersion.trim().slice(0, 32)
            : undefined;
        await db
          .update(companionDevices)
          .set(
            versionStr
              ? { lastSeenAt: new Date(), companionVersion: versionStr }
              : { lastSeenAt: new Date() }
          )
          .where(eq(companionDevices.id, row.deviceId));
        request.authUser = {
          userId: row.userId,
          email: row.email,
          name: row.name,
          deviceId: row.deviceId,
          deviceType: row.deviceType as 'tray' | 'extension',
        };
        return;
      }
    }

    return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Authentication required' });
  }

  return { authenticateRequest };
}
