import { PassThrough, type Readable } from 'node:stream';
import { crc32 } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: Buffer;
  modifiedAt?: Date;
}

export interface StreamingZipEntry {
  name: string;
  stream: () => Promise<Readable> | Readable;
  modifiedAt?: Date;
}

function toDosTimeDate(date: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  return {
    time: (hours << 11) | (minutes << 5) | seconds,
    date: ((year - 1980) << 9) | (month << 5) | day,
  };
}

function sanitizeZipEntryName(rawName: string): string {
  const base = rawName.replace(/[\\/]+/g, '_').replace(/[\u0000-\u001f]/g, '').trim();
  return base || 'attachment';
}

export function deduplicateZipEntryName(name: string, used: Set<string>): string {
  const clean = sanitizeZipEntryName(name);
  if (!used.has(clean.toLowerCase())) {
    used.add(clean.toLowerCase());
    return clean;
  }
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  let idx = 2;
  while (used.has(`${stem} (${idx})${ext}`.toLowerCase())) {
    idx += 1;
  }
  const unique = `${stem} (${idx})${ext}`;
  used.add(unique.toLowerCase());
  return unique;
}

/**
 * Pure Node.js STORE (uncompressed) PKZIP archive builder using Node 22+/24 built-in zlib.crc32.
 * Suitable for small in-memory archives & tests.
 */
export function buildZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const usedNames = new Set<string>();
  let offset = 0;

  for (const entry of entries) {
    const filename = deduplicateZipEntryName(entry.name, usedNames);
    const nameBuf = Buffer.from(filename, 'utf8');
    const dataBuf = entry.data;
    const checksum = crc32(dataBuf) >>> 0;
    const dos = toDosTimeDate(entry.modifiedAt ?? new Date());

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(dos.time, 10);
    local.writeUInt16LE(dos.date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dos.time, 12);
    central.writeUInt16LE(dos.date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

async function writeChunk(stream: PassThrough, chunk: Buffer): Promise<void> {
  if (stream.destroyed) throw new Error('ZIP_STREAM_ABORTED');
  if (!stream.write(chunk)) {
    await new Promise<void>((res, rej) => {
      const onDrain = () => {
        cleanup();
        res();
      };
      const onClose = () => {
        cleanup();
        rej(new Error('ZIP_STREAM_ABORTED'));
      };
      const onErr = (err: Error) => {
        cleanup();
        rej(err);
      };
      const cleanup = () => {
        stream.off('drain', onDrain);
        stream.off('close', onClose);
        stream.off('error', onErr);
      };
      stream.once('drain', onDrain);
      stream.once('close', onClose);
      stream.once('error', onErr);
    });
  }
}

/**
 * Bounded-memory streaming PKZIP builder using Data Descriptors (flag bit 3 = 0x0008).
 * Streams each source file sequentially directly to the output PassThrough stream without
 * buffering entire files or archives in memory. Handles duplicate filenames safely.
 */
export function createStreamingZip(entries: StreamingZipEntry[]): PassThrough {
  const out = new PassThrough({ highWaterMark: 256 * 1024 });

  void (async () => {
    const centralParts: Buffer[] = [];
    const usedNames = new Set<string>();
    let offset = 0;

    try {
      for (const entry of entries) {
        const filename = deduplicateZipEntryName(entry.name, usedNames);
        const nameBuf = Buffer.from(filename, 'utf8');
        const dos = toDosTimeDate(entry.modifiedAt ?? new Date());
        const localOffset = offset;

        // Local file header with UTF-8 (0x0800) + Data Descriptor (0x0008)
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0808, 6);
        local.writeUInt16LE(0, 8); // STORE
        local.writeUInt16LE(dos.time, 10);
        local.writeUInt16LE(dos.date, 12);
        local.writeUInt32LE(0, 14); // crc in descriptor
        local.writeUInt32LE(0, 18); // comp size in descriptor
        local.writeUInt32LE(0, 22); // uncomp size in descriptor
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);

        await writeChunk(out, local);
        await writeChunk(out, nameBuf);
        offset += local.length + nameBuf.length;

        const src = await entry.stream();
        let runningCrc = 0;
        let fileSize = 0;
        try {
          for await (const rawChunk of src) {
            const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
            runningCrc = crc32(buf, runningCrc) >>> 0;
            fileSize += buf.length;
            await writeChunk(out, buf);
            offset += buf.length;
          }
        } catch (err) {
          src.destroy?.();
          throw err;
        }

        // Data Descriptor (16 bytes with signature 0x08074b50)
        const desc = Buffer.alloc(16);
        desc.writeUInt32LE(0x08074b50, 0);
        desc.writeUInt32LE(runningCrc >>> 0, 4);
        desc.writeUInt32LE(fileSize >>> 0, 8);
        desc.writeUInt32LE(fileSize >>> 0, 12);
        await writeChunk(out, desc);
        offset += desc.length;

        // Central directory header
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0808, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(dos.time, 12);
        central.writeUInt16LE(dos.date, 14);
        central.writeUInt32LE(runningCrc >>> 0, 16);
        central.writeUInt32LE(fileSize >>> 0, 20);
        central.writeUInt32LE(fileSize >>> 0, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(localOffset >>> 0, 42);
        centralParts.push(central, nameBuf);
      }

      const centralDirBuf = Buffer.concat(centralParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(centralDirBuf.length >>> 0, 12);
      eocd.writeUInt32LE(offset >>> 0, 16);
      eocd.writeUInt16LE(0, 20);

      await writeChunk(out, centralDirBuf);
      await writeChunk(out, eocd);
      out.end();
    } catch (err) {
      if (!out.destroyed) out.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  })();

  return out;
}
