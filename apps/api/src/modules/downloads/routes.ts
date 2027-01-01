import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isExcludedExtensionFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    lower.endsWith('.test.mjs') ||
    lower.endsWith('.test.js') ||
    lower.endsWith('.spec.js') ||
    lower.endsWith('.map') ||
    lower.endsWith('.md') ||
    lower.startsWith('.git')
  );
}

/** Builds a clean uncompressed PKZIP (Store) archive from a directory without external binaries. */
function buildZipFromDir(rootDir: string): Buffer {
  const files: Array<{ relPath: string; data: Buffer }> = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        if (!isExcludedExtensionFile(rel)) {
          files.push({ relPath: rel, data: fs.readFileSync(full) });
        }
      }
    }
  }
  walk(rootDir);

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath, 'utf8');
    const crc = computeCrc32(file.data);
    const size = file.data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const localEntry = Buffer.concat([localHeader, nameBuf, file.data]);
    localParts.push(localEntry);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(Buffer.concat([centralHeader, nameBuf]));
    offset += localEntry.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function findFirstExisting(paths: string[]): string | null {
  for (const p of paths) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

function findNewestByExt(dir: string, ext: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const matches = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(ext))
    .map((f) => {
      const full = path.join(dir, f);
      return { full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches.length > 0 ? matches[0].full : null;
}

interface CachedFileMeta {
  mtimeMs: number;
  sizeBytes: number;
  sha256: string;
}

const hashCache = new Map<string, CachedFileMeta>();

function fileMetadata(target: string | null, version: string, platform: string) {
  if (!target || !fs.existsSync(target)) {
    return {
      available: false,
      version,
      platform,
      filename: null as string | null,
      sizeBytes: 0,
      sha256: null as string | null,
    };
  }
  const stat = fs.statSync(target);
  const cached = hashCache.get(target);
  let sha256: string;
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
    sha256 = cached.sha256;
  } else {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(target));
    sha256 = hash.digest('hex');
    hashCache.set(target, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, sha256 });
  }
  return {
    available: true,
    version,
    platform,
    filename: path.basename(target),
    sizeBytes: stat.size,
    sha256,
  };
}

function readJsonVersion(filePath: string, fallback: string): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // ignore
  }
  return fallback;
}

export function registerDownloadRoutes(app: FastifyInstance) {
  const cwd = process.cwd();
  const repoRoot = fs.existsSync(path.join(cwd, 'apps', 'extension'))
    ? cwd
    : path.resolve(cwd, '..', '..');

  const extensionDir = path.join(repoRoot, 'apps', 'extension');
  const desktopTauriConf = path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json');
  const desktopReleaseDir = path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'target', 'release');
  const desktopDebugDir = path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'target', 'debug');

  const resolveArtifacts = () => {
    const desktopVersion = readJsonVersion(desktopTauriConf, '0.2.0');
    const extensionVersion = readJsonVersion(path.join(extensionDir, 'manifest.json'), '0.2.0');

    const nsisPath =
      findNewestByExt(path.join(desktopReleaseDir, 'bundle', 'nsis'), '.exe') ??
      findNewestByExt(path.join(desktopDebugDir, 'bundle', 'nsis'), '.exe');
    const msiPath =
      findNewestByExt(path.join(desktopReleaseDir, 'bundle', 'msi'), '.msi') ??
      findNewestByExt(path.join(desktopDebugDir, 'bundle', 'msi'), '.msi');
    const exePath = findFirstExisting([
      path.join(desktopReleaseDir, 'cadence-desktop.exe'),
      path.join(desktopDebugDir, 'cadence-desktop.exe'),
    ]);
    const dmgPath =
      findNewestByExt(path.join(desktopReleaseDir, 'bundle', 'dmg'), '.dmg') ??
      findNewestByExt(path.join(desktopDebugDir, 'bundle', 'dmg'), '.dmg');

    const extensionReady = fs.existsSync(path.join(extensionDir, 'manifest.json'));
    let extensionZipMeta = {
      available: false,
      version: extensionVersion,
      platform: 'Chrome / Edge / Brave (Manifest V3)',
      filename: null as string | null,
      sizeBytes: 0,
      sha256: null as string | null,
    };
    if (extensionReady) {
      const zipBuf = buildZipFromDir(extensionDir);
      extensionZipMeta = {
        available: true,
        version: extensionVersion,
        platform: 'Chrome / Edge / Brave (Manifest V3)',
        filename: `cadence-chromium-extension-v${extensionVersion}.zip`,
        sizeBytes: zipBuf.length,
        sha256: crypto.createHash('sha256').update(zipBuf).digest('hex'),
      };
    }

    const installerPath = nsisPath ?? msiPath;
    return {
      extensionAvailable: extensionReady,
      desktopExeAvailable: Boolean(exePath),
      desktopDmgAvailable: Boolean(dmgPath),
      desktopInstallerAvailable: Boolean(installerPath),
      installerFilename: installerPath ? path.basename(installerPath) : null,
      desktopVersion,
      extensionVersion,
      extensionZip: extensionZipMeta,
      desktopInstallerNsis: fileMetadata(nsisPath, desktopVersion, 'Windows 10/11 (x64 NSIS Setup)'),
      desktopInstallerMsi: fileMetadata(msiPath, desktopVersion, 'Windows 10/11 (x64 MSI)'),
      desktopExe: fileMetadata(exePath, desktopVersion, 'Windows 10/11 (x64 Portable)'),
      desktopInstallerDmg: fileMetadata(dmgPath, desktopVersion, 'macOS (Universal / Apple Silicon DMG)'),
      nsisPath,
      msiPath,
      exePath,
      dmgPath,
      installerPath,
    };
  };

  app.get('/api/downloads/status', async () => {
    const info = resolveArtifacts();
    return {
      extensionAvailable: info.extensionAvailable,
      desktopExeAvailable: info.desktopExeAvailable,
      desktopDmgAvailable: info.desktopDmgAvailable,
      desktopInstallerAvailable: info.desktopInstallerAvailable,
      installerFilename: info.installerFilename,
      desktopVersion: info.desktopVersion,
      extensionVersion: info.extensionVersion,
      extensionZip: info.extensionZip,
      desktopInstallerNsis: info.desktopInstallerNsis,
      desktopInstallerMsi: info.desktopInstallerMsi,
      desktopExe: info.desktopExe,
      desktopInstallerDmg: info.desktopInstallerDmg,
    };
  });

  app.get('/api/downloads/extension', async (_request, reply) => {
    if (!fs.existsSync(path.join(extensionDir, 'manifest.json'))) {
      return reply.code(404).send({
        error: 'EXTENSION_NOT_FOUND',
        message: 'Chromium extension source directory is missing.',
      });
    }
    const extVer = readJsonVersion(path.join(extensionDir, 'manifest.json'), '0.2.0');
    const zipBuffer = buildZipFromDir(extensionDir);
    const filename = `cadence-chromium-extension-v${extVer}.zip`;
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', zipBuffer.length)
      .header('X-Artifact-Version', extVer);
    return reply.send(zipBuffer);
  });

  app.get('/api/downloads/desktop-installer', async (_request, reply) => {
    const info = resolveArtifacts();
    const target = info.nsisPath ?? info.msiPath ?? info.exePath;
    if (!target) {
      return reply.code(404).send({
        error: 'DESKTOP_INSTALLER_NOT_BUILT',
        message: 'Windows Focus Island installer has not been built yet.',
      });
    }
    const stat = fs.statSync(target);
    const filename = path.basename(target);
    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', stat.size)
      .header('X-Artifact-Version', info.desktopVersion);
    return reply.send(fs.createReadStream(target));
  });

  app.get('/api/downloads/desktop-msi', async (_request, reply) => {
    const info = resolveArtifacts();
    if (!info.msiPath) {
      return reply.code(404).send({
        error: 'DESKTOP_MSI_NOT_BUILT',
        message: 'Windows MSI installer has not been built yet.',
      });
    }
    const stat = fs.statSync(info.msiPath);
    const filename = path.basename(info.msiPath);
    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', stat.size)
      .header('X-Artifact-Version', info.desktopVersion);
    return reply.send(fs.createReadStream(info.msiPath));
  });

  app.get('/api/downloads/desktop-exe', async (_request, reply) => {
    const info = resolveArtifacts();
    if (!info.exePath) {
      return reply.code(404).send({
        error: 'DESKTOP_BINARY_NOT_BUILT',
        message: 'Windows portable executable has not been built yet.',
      });
    }
    const stat = fs.statSync(info.exePath);
    const filename = path.basename(info.exePath);
    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', stat.size)
      .header('X-Artifact-Version', info.desktopVersion);
    return reply.send(fs.createReadStream(info.exePath));
  });

  app.get('/api/downloads/desktop-dmg', async (_request, reply) => {
    const info = resolveArtifacts();
    if (!info.dmgPath) {
      return reply.code(404).send({
        error: 'DESKTOP_DMG_NOT_BUILT',
        message: 'macOS Focus Island (.dmg) has not been built or uploaded yet.',
      });
    }
    const stat = fs.statSync(info.dmgPath);
    const filename = path.basename(info.dmgPath);
    reply
      .header('Content-Type', 'application/x-apple-diskimage')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', stat.size)
      .header('X-Artifact-Version', info.desktopVersion);
    return reply.send(fs.createReadStream(info.dmgPath));
  });
}
