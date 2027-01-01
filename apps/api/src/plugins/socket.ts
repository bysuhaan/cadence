import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { verifyUserJwt } from '../lib/crypto.js';
import { SESSION_COOKIE_NAME } from './auth.js';

export type RealtimeHub = ReturnType<typeof createRealtimeHub>;

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  }
  return out;
}

export function createRealtimeHub(httpServer: HttpServer, appOrigin: string, jwtSecret: string) {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: appOrigin,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const authToken =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
        cookies[SESSION_COOKIE_NAME];
      if (!authToken) {
        return next(new Error('UNAUTHORIZED'));
      }
      const claims = await verifyUserJwt(authToken, jwtSecret);
      if (!claims) {
        return next(new Error('UNAUTHORIZED'));
      }
      socket.data.userId = claims.sub;
      socket.data.name = claims.name;
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    socket.join('workspace:main');
    socket.join(`user:${userId}`);
    socket.emit('sync:hello', { serverTime: new Date().toISOString() });
  });

  return {
    io,
    emitWorkspace(event: string, payload: Record<string, unknown>) {
      io.to('workspace:main').emit(event, {
        ...payload,
        serverTime: new Date().toISOString(),
      });
    },
    emitUser(userId: string, event: string, payload: Record<string, unknown>) {
      io.to(`user:${userId}`).emit(event, {
        ...payload,
        serverTime: new Date().toISOString(),
      });
    },
    async close() {
      await io.close();
    },
  };
}
