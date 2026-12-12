import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import {
  buildZipBlob,
  compareNaturalPath,
  computeZipCrc32,
  extractZipEntryBytes,
  indexZipArchive,
  readZipEntries,
  sanitizeZipEntryPath,
} from "./zip";

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(blob);
  });
}

function buildDeflateZip(entries: Array<{ name: string; bytes: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = computeZipCrc32(e.bytes);
    const comp = new Uint8Array(deflateRawSync(e.bytes));
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true); // Deflate
    lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, e.bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, e.bytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, comp);
    centralParts.push(ch);
    offset += lh.length + comp.length;
  }
  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = [...localParts, ...centralParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of all) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

describe("shared pure-JS ZIP core", () => {
  it("sanitizes paths and rejects traversal", () => {
    expect(sanitizeZipEntryPath("chapter1\\001.webp")).toBe("chapter1/001.webp");
    expect(sanitizeZipEntryPath("/OEBPS/ch1.xhtml")).toBe("OEBPS/ch1.xhtml");
    expect(sanitizeZipEntryPath("../evil.txt")).toBeNull();
    expect(sanitizeZipEntryPath("a/../../b")).toBeNull();
    expect(sanitizeZipEntryPath("dir/")).toBeNull();
  });

  it("sorts paths naturally so page2 precedes page10", () => {
    const sorted = ["p10.jpg", "p2.jpg", "p1.jpg", "p11.jpg"].sort(
      compareNaturalPath,
    );
    expect(sorted).toEqual(["p1.jpg", "p2.jpg", "p10.jpg", "p11.jpg"]);
  });

  it("round-trips Store-mode ZIP preserving entry order (e.g. EPUB mimetype first)", async () => {
    const enc = new TextEncoder();
    const blob = buildZipBlob(
      [
        { name: "mimetype", bytes: enc.encode("application/epub+zip") },
        { name: "OEBPS/ch1.xhtml", bytes: enc.encode("<html/>") },
      ],
      { mimeType: "application/epub+zip" },
    );
    expect(blob.type).toBe("application/epub+zip");
    const raw = await blobToUint8Array(blob);
    const idx = indexZipArchive(raw);
    expect(idx.map((e) => e.name)).toEqual(["mimetype", "OEBPS/ch1.xhtml"]);
    const map = await readZipEntries(raw);
    expect(new TextDecoder().decode(map.get("mimetype"))).toBe(
      "application/epub+zip",
    );
    expect(new TextDecoder().decode(map.get("OEBPS/ch1.xhtml"))).toBe("<html/>");
  });

  it("inflates Deflate (method 8) ZIP entries and enforces size limits", async () => {
    const payload = new TextEncoder().encode("Hello BYOK Manga & EPUB! ".repeat(500));
    const zipBytes = buildDeflateZip([
      { name: "chapter/01.txt", bytes: payload },
    ]);
    const idx = indexZipArchive(zipBytes);
    expect(idx).toHaveLength(1);
    expect(idx[0]!.compressionMethod).toBe(8);
    const extracted = await extractZipEntryBytes(zipBytes, idx[0]!);
    expect(new TextDecoder().decode(extracted)).toBe(
      new TextDecoder().decode(payload),
    );
    expect(extracted.byteLength).toBe(payload.byteLength);

    await expect(
      readZipEntries(zipBytes, { maxEntryBytes: 100 }),
    ).rejects.toThrow(/exceeds max size/i);
  });
});
