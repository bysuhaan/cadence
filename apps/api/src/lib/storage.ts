import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { MultipartFile } from '@fastify/multipart';
import { isExecutableFilename, type ScanStatus, type StorageClass } from '@tracker/shared';

export const TEMP_SUBDIR = 'temporary';
export const MARKETPLACE_SUBDIR = 'marketplace';
export const STAGING_SUBDIR = 'staging';
export const QUARANTINE_SUBDIR = 'quarantine';

export async function ensureUploadDir(uploadDir: string): Promise<string> {
  const resolved = path.resolve(uploadDir);
  await Promise.all([
    fs.mkdir(resolved, { recursive: true }),
    fs.mkdir(path.join(resolved, TEMP_SUBDIR), { recursive: true }),
    fs.mkdir(path.join(resolved, MARKETPLACE_SUBDIR), { recursive: true }),
    fs.mkdir(path.join(resolved, STAGING_SUBDIR), { recursive: true }),
    fs.mkdir(path.join(resolved, QUARANTINE_SUBDIR), { recursive: true }),
  ]);
  return resolved;
}

export function sanitizeStorageSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 128) || 'file';
}

export function sanitizeOriginalFilename(raw: string | undefined): string {
  const base = path.basename((raw || 'attachment').replace(/\\/g, '/'));
  const cleaned = base.replace(/[\u0000-\u001f\r\n"]/g, '_').trim();
  return (cleaned || 'attachment').slice(0, 255);
}

/**
 * Resolves a storage key strictly inside uploadDir. Throws PATH_TRAVERSAL on any escape attempt.
 */
export function resolveSafeStoragePath(uploadDir: string, storageKey: string): string {
  if (!storageKey || storageKey.includes('\0')) {
    const err = new Error('INVALID_STORAGE_KEY');
    (err as Error & { code?: string }).code = 'PATH_TRAVERSAL';
    throw err;
  }
  const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized.split('/').some((seg) => seg === '..' || seg === '')) {
    const err = new Error('PATH_TRAVERSAL');
    (err as Error & { code?: string }).code = 'PATH_TRAVERSAL';
    throw err;
  }
  const base = path.resolve(uploadDir);
  const resolved = path.resolve(base, normalized);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    const err = new Error('PATH_TRAVERSAL');
    (err as Error & { code?: string }).code = 'PATH_TRAVERSAL';
    throw err;
  }
  return resolved;
}

export async function getAvailableDiskBytes(uploadDir: string): Promise<number | null> {
  try {
    await ensureUploadDir(uploadDir);
    if (typeof fs.statfs !== 'function') return null;
    const stats = await fs.statfs(path.resolve(uploadDir));
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export interface ClamAvConfig {
  host?: string;
  port?: number;
  timeoutMs?: number;
}

/**
 * Optional ClamAV INSTREAM scanner.
 * Strictly returns UNSCANNED when no ClamAV host is configured — never fabricates CLEAN.
 */
export async function scanFileWithClamAv(
  filePath: string,
  clam?: ClamAvConfig
): Promise<{ status: ScanStatus; detail: string | null }> {
  const host = clam?.host?.trim();
  if (!host) {
    return { status: 'UNSCANNED', detail: null };
  }
  const port = clam?.port ?? 3310;
  const timeoutMs = clam?.timeoutMs ?? 10_000;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: ScanStatus, detail: string | null) => {
      if (settled) return;
      settled = true;
      resolve({ status, detail });
    };

    const socket = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      finish('SCAN_FAILED', 'ClamAV timed out');
    });
    socket.on('error', (err) => {
      finish('SCAN_FAILED', `ClamAV unreachable: ${err.message}`);
    });
    socket.on('data', (d) => chunks.push(d));
    socket.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
      if (/\bOK$/i.test(text)) {
        finish('CLEAN', text);
      } else if (/FOUND$/i.test(text)) {
        finish('BLOCKED', text);
      } else {
        finish('SCAN_FAILED', text || 'Unexpected ClamAV response');
      }
    });

    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const rs = fsSync.createReadStream(filePath, { highWaterMark: 64 * 1024 });
      rs.on('data', (chunk: string | Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(buf.length, 0);
        if (!socket.write(lenBuf) || !socket.write(buf)) {
          rs.pause();
          socket.once('drain', () => rs.resume());
        }
      });
      rs.on('end', () => {
        const zero = Buffer.alloc(4);
        socket.write(zero);
      });
      rs.on('error', (err) => {
        socket.destroy();
        finish('SCAN_FAILED', `Read error during scan: ${err.message}`);
      });
    });
  });
}

export async function quarantineFile(uploadDir: string, storageKey: string): Promise<string> {
  const src = resolveSafeStoragePath(uploadDir, storageKey);
  const qName = `${randomUUID()}-${path.basename(src)}`;
  const qKey = `${QUARANTINE_SUBDIR}/${qName}`;
  const dst = resolveSafeStoragePath(uploadDir, qKey);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.rename(src, dst);
  return qKey;
}

export interface SaveStreamOptions {
  uploadDir: string;
  filePart: MultipartFile;
  maxBytes: number;
  storageClass: StorageClass;
  subdir?: string;
  clam?: ClamAvConfig;
}

export interface SavedFileResult {
  storageKey: string;
  storageSubdir: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isExecutable: boolean;
  scanStatus: ScanStatus;
  scanDetail: string | null;
}

/**
 * Streams a multipart upload directly to a staging file while hashing SHA-256,
 * then moves it atomically to its isolated storage class directory.
 */
export async function saveMultipartFile(
  uploadDirOrOpts: string | SaveStreamOptions,
  maybePart?: MultipartFile,
  maybeMaxBytes?: number
): Promise<SavedFileResult> {
  const opts: SaveStreamOptions =
    typeof uploadDirOrOpts === 'string'
      ? {
          uploadDir: uploadDirOrOpts,
          filePart: maybePart!,
          maxBytes: maybeMaxBytes!,
          storageClass: 'TEMPORARY_TRANSFER',
        }
      : uploadDirOrOpts;

  const baseDir = await ensureUploadDir(opts.uploadDir);
  const originalName = sanitizeOriginalFilename(opts.filePart.filename);
  const safeExt = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
  const stagingKey = `${STAGING_SUBDIR}/${randomUUID()}${safeExt}`;
  const stagingPath = resolveSafeStoragePath(baseDir, stagingKey);

  const hash = createHash('sha256');
  let total = 0;
  const writeStream = fsSync.createWriteStream(stagingPath, { flags: 'wx' });

  try {
    for await (const rawChunk of opts.filePart.file) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      total += chunk.length;
      if (total > opts.maxBytes) {
        const err = new Error('FILE_TOO_LARGE');
        (err as Error & { code?: string }).code = 'FILE_TOO_LARGE';
        throw err;
      }
      hash.update(chunk);
      if (!writeStream.write(chunk)) {
        await new Promise<void>((res, rej) => {
          writeStream.once('drain', res);
          writeStream.once('error', rej);
        });
      }
    }
    await new Promise<void>((res, rej) => {
      writeStream.end((err?: Error | null) => (err ? rej(err) : res()));
    });
  } catch (err) {
    writeStream.destroy();
    await fs.unlink(stagingPath).catch(() => {});
    throw err;
  }

  const sha256 = hash.digest('hex');
  const isExecutable = isExecutableFilename(originalName);
  const scan = await scanFileWithClamAv(stagingPath, opts.clam);

  if (scan.status === 'BLOCKED') {
    const qKey = await quarantineFile(baseDir, stagingKey);
    return {
      storageKey: qKey,
      storageSubdir: QUARANTINE_SUBDIR,
      originalName,
      mimeType: opts.filePart.mimetype || 'application/octet-stream',
      sizeBytes: total,
      sha256,
      isExecutable,
      scanStatus: 'BLOCKED',
      scanDetail: scan.detail,
    };
  }

  const targetSubdir =
    opts.storageClass === 'MARKETPLACE_PERMANENT'
      ? opts.subdir || MARKETPLACE_SUBDIR
      : opts.subdir || TEMP_SUBDIR;
  const cleanSubdir = targetSubdir
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map(sanitizeStorageSegment)
    .join('/');
  const finalKey = `${cleanSubdir}/${randomUUID()}${safeExt}`;
  const finalPath = resolveSafeStoragePath(baseDir, finalKey);
  await fs.mkdir(path.dirname(finalPath), { recursive: true });
  await fs.rename(stagingPath, finalPath);

  return {
    storageKey: finalKey,
    storageSubdir: cleanSubdir,
    originalName,
    mimeType: opts.filePart.mimetype || 'application/octet-stream',
    sizeBytes: total,
    sha256,
    isExecutable,
    scanStatus: scan.status,
    scanDetail: scan.detail,
  };
}

export async function copyTempFileToMarketplacePermanent(
  uploadDir: string,
  sourceStorageKey: string,
  originalName: string,
  resourceId: string,
  versionId: string
): Promise<{ storageKey: string; storageSubdir: string; sizeBytes: number; sha256: string }> {
  const baseDir = await ensureUploadDir(uploadDir);
  const srcPath = await resolveExistingFilePath(baseDir, sourceStorageKey);
  const safeExt = path.extname(sanitizeOriginalFilename(originalName)).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
  const subdir = `${MARKETPLACE_SUBDIR}/${sanitizeStorageSegment(resourceId)}/${sanitizeStorageSegment(versionId)}`;
  const destKey = `${subdir}/${randomUUID()}${safeExt}`;
  const destPath = resolveSafeStoragePath(baseDir, destKey);
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  await fs.copyFile(srcPath, destPath);

  const hash = createHash('sha256');
  let sizeBytes = 0;
  for await (const chunk of fsSync.createReadStream(destPath)) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    sizeBytes += buf.length;
    hash.update(buf);
  }
  return { storageKey: destKey, storageSubdir: subdir, sizeBytes, sha256: hash.digest('hex') };
}

/**
 * Resolves existing file path, supporting legacy flat keys directly under UPLOAD_DIR.
 */
export async function resolveExistingFilePath(uploadDir: string, storageKey: string): Promise<string> {
  const direct = resolveSafeStoragePath(uploadDir, storageKey);
  try {
    await fs.access(direct);
    return direct;
  } catch {
    const legacy = resolveSafeStoragePath(uploadDir, path.basename(storageKey));
    await fs.access(legacy);
    return legacy;
  }
}

export async function readStoredFile(uploadDir: string, storageKey: string): Promise<Buffer> {
  const fullPath = await resolveExistingFilePath(uploadDir, storageKey);
  return fs.readFile(fullPath);
}

export async function openStoredFileStream(uploadDir: string, storageKey: string): Promise<fsSync.ReadStream> {
  const fullPath = await resolveExistingFilePath(uploadDir, storageKey);
  return fsSync.createReadStream(fullPath);
}

export async function deleteStoredFile(uploadDir: string, storageKey: string): Promise<void> {
  const candidates = [
    resolveSafeStoragePath(uploadDir, storageKey),
    resolveSafeStoragePath(uploadDir, path.basename(storageKey)),
  ];
  for (const fullPath of candidates) {
    try {
      await fs.unlink(fullPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
  }
}

export async function cleanupAbandonedStagingFiles(uploadDir: string, maxAgeMs: number, nowMs = Date.now()): Promise<number> {
  const baseDir = await ensureUploadDir(uploadDir);
  const stagingDir = path.join(baseDir, STAGING_SUBDIR);
  let removed = 0;
  const entries = await fs.readdir(stagingDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(stagingDir, entry.name);
    try {
      const st = await fs.stat(full);
      if (nowMs - st.mtimeMs >= maxAgeMs) {
        await fs.unlink(full);
        removed += 1;
      }
    } catch {
      // ignore races
    }
  }
  return removed;
}
