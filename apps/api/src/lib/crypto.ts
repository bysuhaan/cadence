import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';

const scryptAsync = promisify(crypto.scrypt);
interface Argon2Options {
  message: string | Buffer;
  nonce: Buffer;
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
}

function argon2Async(algorithm: 'argon2id', options: Argon2Options): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    (crypto as unknown as {
      argon2: (
        alg: 'argon2id',
        opts: Argon2Options,
        cb: (err: Error | null, derivedKey: Buffer) => void
      ) => void;
    }).argon2(algorithm, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const ARGON2_MEMORY_KIB = 19456; // OWASP recommended 19 MiB
const ARGON2_PASSES = 2;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;

/**
 * Hash passwords using Node.js 24 native Argon2id in standard PHC string format.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await argon2Async('argon2id', {
    message: password,
    nonce: salt,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
  });
  const saltB64 = salt.toString('base64').replace(/=+$/, '');
  const hashB64 = derived.toString('base64').replace(/=+$/, '');
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${saltB64}$${hashB64}`;
}

/**
 * Verify Argon2id PHC hashes (and legacy scrypt hashes for archived records).
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith('$argon2id$')) {
    const parts = stored.split('$');
    if (parts.length !== 6) return false;
    const paramPairs = parts[3].split(',');
    const params: Record<string, number> = {};
    for (const pair of paramPairs) {
      const [k, v] = pair.split('=');
      params[k] = Number(v);
    }
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (!salt.length || !expected.length || !params.m || !params.t || !params.p) return false;
    const derived = await argon2Async('argon2id', {
      message: password,
      nonce: salt,
      parallelism: params.p,
      tagLength: expected.length,
      memory: params.m,
      passes: params.t,
    });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Legacy scrypt format fallback (saltHex:derivedHex)
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateTempPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*_-';
  const all = upper + lower + digits + symbols;
  const required = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (required.length < length) {
    required.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = required.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [required[i], required[j]] = [required[j], required[i]];
  }
  return required.join('');
}

export function generateShortCode(length = 6): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export interface JwtUserClaims {
  sub: string;
  email: string;
  name: string;
  username?: string | null;
  tokenVersion?: number;
}

export async function signUserJwt(
  claims: JwtUserClaims,
  secret: string,
  expiresIn: string = '30d'
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({
    email: claims.email,
    name: claims.name,
    username: claims.username ?? undefined,
    tv: claims.tokenVersion ?? 1,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);
}

export async function verifyUserJwt(token: string, secret: string): Promise<JwtUserClaims | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key);
    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.name !== 'string') {
      return null;
    }
    return {
      sub: payload.sub,
      email: payload.email,
      name: payload.name,
      username: typeof payload.username === 'string' ? payload.username : null,
      tokenVersion: typeof payload.tv === 'number' ? payload.tv : 1,
    };
  } catch {
    return null;
  }
}
