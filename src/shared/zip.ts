/**
 * Zero-dependency pure-JS ZIP reader (Store + Deflate via native DecompressionStream)
 * and Store-mode ZIP writer for local Manga/CBZ archives and EPUB ebooks.
 * Includes ZIP-bomb size caps, path-traversal sanitization, and natural page sorting.
 */

export interface ZipEntryInput {
  name: string;
  bytes: Uint8Array;
}

export interface ZipEntryRecord {
  name: string;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ReadZipOptions {
  /** Max total uncompressed bytes across all extracted entries (default: 512 MB). */
  maxTotalBytes?: number;
  /** Max single uncompressed entry bytes (default: 128 MB). */
  maxEntryBytes?: number;
  /** Max entries in archive (default: 5,000). */
  maxEntries?: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

// Standard IEEE 802.3 CRC-32 table (polynomial 0xEDB88320).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeZipCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Normalize an archive member path and reject path traversal / absolute paths. */
export function sanitizeZipEntryPath(rawName: string): string | null {
  const normalized = String(rawName || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) return null;
  const segments = normalized.split("/");
  const clean: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === ".." || seg.includes("\u0000")) return null;
    clean.push(seg);
  }
  return clean.length > 0 ? clean.join("/") : null;
}

/** Natural filename comparator so page2.jpg sorts before page10.jpg. */
const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function compareNaturalPath(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

function encodeDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime =
    ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Package arbitrary named byte buffers into a standard Store-mode ZIP Blob.
 * Preserves exact input entry ordering (required by EPUB so `mimetype` stays entry #0).
 */
export function buildZipBlob(
  entries: readonly ZipEntryInput[],
  options: { mimeType?: string; now?: Date } = {},
): Blob {
  if (!entries.length) {
    throw new Error("No entries to pack into ZIP");
  }
  if (entries.length >= MAX_UINT16) {
    throw new Error("ZIP entry count exceeds 65534 ZIP32 limit");
  }

  const { dosTime, dosDate } = encodeDosTimeDate(options.now ?? new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  let entryCount = 0;

  for (const entry of entries) {
    const safeName = sanitizeZipEntryPath(entry.name);
    if (!safeName) {
      throw new Error(`Invalid ZIP entry path: ${entry.name}`);
    }
    const nameBytes = textEncoder.encode(safeName);
    if (nameBytes.length > MAX_UINT16) {
      throw new Error(`ZIP entry name exceeds 65535 bytes: ${safeName.slice(0, 40)}`);
    }
    const bytes = entry.bytes;
    const size = bytes.length;
    if (size > MAX_UINT32 || offset + 30 + nameBytes.length + size > MAX_UINT32) {
      throw new Error("ZIP archive exceeds 4GB standard ZIP32 limit");
    }
    const crc = computeZipCrc32(bytes);
    entryCount += 1;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, bytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + bytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;
  if (centralSize > MAX_UINT32 || offset + centralSize > MAX_UINT32) {
    throw new Error("ZIP central directory exceeds ZIP32 limit");
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entryCount, true);
  ev.setUint16(10, entryCount, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], {
    type: options.mimeType ?? "application/zip",
  });
}

function locateEocd(buf: Uint8Array): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      const view = new DataView(buf.buffer, buf.byteOffset + i, 22);
      const commentLen = view.getUint16(20, true);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Parse a ZIP archive's Central Directory without decompressing entry payloads.
 * Ideal for lazy/on-demand extraction of large Manga/CBZ archives.
 */
export function indexZipArchive(
  buf: Uint8Array,
  options: Pick<ReadZipOptions, "maxEntries" | "maxEntryBytes"> = {},
): ZipEntryRecord[] {
  const maxEntries = options.maxEntries ?? 5000;
  const maxEntryBytes = options.maxEntryBytes ?? 128 * 1024 * 1024;
  if (buf.length < 22) {
    throw new Error("Invalid ZIP archive (file too small)");
  }
  const eocdPos = locateEocd(buf);
  if (eocdPos < 0) {
    throw new Error("Invalid ZIP archive (missing End of Central Directory)");
  }

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const totalEntries = view.getUint16(eocdPos + 10, true);
  const centralSize = view.getUint32(eocdPos + 12, true);
  const centralOffset = view.getUint32(eocdPos + 16, true);

  if (
    totalEntries === MAX_UINT16 ||
    centralSize === MAX_UINT32 ||
    centralOffset === MAX_UINT32
  ) {
    throw new Error("ZIP64 archives are not supported");
  }
  if (totalEntries > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${maxEntries})`);
  }
  if (centralOffset + centralSize > buf.length) {
    throw new Error("Invalid ZIP central directory bounds");
  }

  const entries: ZipEntryRecord[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length) {
      throw new Error("Truncated ZIP central directory header");
    }
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory signature");
    }
    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const crc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > buf.length) {
      throw new Error("Truncated ZIP central directory entry metadata");
    }

    const rawName = textDecoder.decode(buf.subarray(cursor + 46, nameEnd));
    cursor = nameEnd + extraLen + commentLen;

    if ((flags & 0x0001) !== 0) {
      throw new Error("Encrypted ZIP entries are not supported");
    }
    if (
      compressedSize === MAX_UINT32 ||
      uncompressedSize === MAX_UINT32 ||
      localHeaderOffset === MAX_UINT32
    ) {
      throw new Error("ZIP64 entries are not supported");
    }
    if (rawName.endsWith("/")) continue;
    const safeName = sanitizeZipEntryPath(rawName);
    if (!safeName) continue;
    if (uncompressedSize > maxEntryBytes) {
      throw new Error(
        `ZIP entry "${safeName}" exceeds max size (${maxEntryBytes} bytes)`,
      );
    }

    entries.push({
      name: safeName,
      compressionMethod,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }
  return entries;
}

async function inflateRawWithLimit(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new Error("Browser DecompressionStream API is unavailable");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    try {
      await writer.write(compressed as BufferSource);
      await writer.close();
    } catch {
      // reader error or stream cancel will surface below
    }
  })();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Decompressed ZIP entry exceeds max size (${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
    await writePromise;
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

/** Extract a single indexed entry from a ZIP buffer (supports Store 0 and Deflate 8). */
export async function extractZipEntryBytes(
  buf: Uint8Array,
  entry: ZipEntryRecord,
  maxEntryBytes = 128 * 1024 * 1024,
): Promise<Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pos = entry.localHeaderOffset;
  if (pos + 30 > buf.length || view.getUint32(pos, true) !== 0x04034b50) {
    throw new Error(`Invalid local header for ZIP entry "${entry.name}"`);
  }
  const localNameLen = view.getUint16(pos + 26, true);
  const localExtraLen = view.getUint16(pos + 28, true);
  const dataStart = pos + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Truncated payload for ZIP entry "${entry.name}"`);
  }
  const compressed = buf.subarray(dataStart, dataEnd);
  let bytes: Uint8Array;
  if (entry.compressionMethod === 0) {
    if (compressed.length > maxEntryBytes) {
      throw new Error(`ZIP entry "${entry.name}" exceeds max size`);
    }
    bytes = compressed.slice();
  } else if (entry.compressionMethod === 8) {
    bytes = await inflateRawWithLimit(compressed, maxEntryBytes);
  } else {
    throw new Error(
      `Unsupported ZIP compression method ${entry.compressionMethod} for "${entry.name}"`,
    );
  }
  if (computeZipCrc32(bytes) !== entry.crc32) {
    throw new Error(`CRC-32 mismatch for ZIP entry "${entry.name}"`);
  }
  return bytes;
}

/** Convenience helper to extract all entries from a ZIP buffer with total-size protection. */
export async function readZipEntries(
  buf: Uint8Array,
  options: ReadZipOptions = {},
): Promise<Map<string, Uint8Array>> {
  const maxEntryBytes = options.maxEntryBytes ?? 128 * 1024 * 1024;
  const maxTotalBytes = options.maxTotalBytes ?? 512 * 1024 * 1024;
  const index = indexZipArchive(buf, {
    maxEntries: options.maxEntries,
    maxEntryBytes,
  });
  const map = new Map<string, Uint8Array>();
  let total = 0;
  for (const entry of index) {
    const remaining = maxTotalBytes - total;
    if (remaining < 0) {
      throw new Error(`ZIP archive exceeds total size limit (${maxTotalBytes} bytes)`);
    }
    const bytes = await extractZipEntryBytes(
      buf,
      entry,
      Math.min(maxEntryBytes, remaining),
    );
    total += bytes.byteLength;
    map.set(entry.name, bytes);
  }
  return map;
}
