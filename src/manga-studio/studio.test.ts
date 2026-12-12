import { describe, expect, it, vi } from "vitest";

import { buildZipBlob, readZipEntries } from "../shared/zip";
import { studioT } from "./i18n";
import {
  bytesToDataUrl,
  computePdfRenderScale,
  loadImageFilesBook,
  loadStudioBookFromFiles,
  loadZipBookFromBytes,
} from "./loader";
import {
  createInitialPageState,
  exportStudioBook,
  normalizeEditableBoxes,
  rerenderPageWithBubbles,
  runBatchPageTranslation,
  translateStudioPage,
  updateBubbleInList,
  type MangaRendererBoxInput,
  type MangaRendererLike,
  type StudioPageState,
} from "./renderer-bridge";

/** Minimal valid baseline RGB JPEG (1x1) with SOF0 + EOI so PDF exporter accepts it directly. */
function makeMinimalBaselineJpeg(width = 100, height = 140, markerByte = 0x11): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0 (Baseline DCT)
    0x00, 0x11, // length = 17 (8 + 3*3)
    0x08, // 8-bit precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // 3 components (RGB/YCbCr)
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x00,
    0x03, 0x11, 0x00,
    0xff, 0xda, // SOS
    0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    markerByte,
    0xff, 0xd9, // EOI
  ]);
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsArrayBuffer(blob);
  });
}

function makeFileWithBytes(
  bytes: Uint8Array,
  name: string,
  type: string,
  relativePath?: string,
): { file: File; relativePath?: string } {
  const file = new File([bytes as BlobPart], name, { type });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  }
  return { file, relativePath };
}

describe("Local Manga Studio — Loader", () => {
  it("loads .zip/.cbz lazily in natural page order while skipping __MACOSX, dot-files, and non-images", async () => {
    const p1Bytes = makeMinimalBaselineJpeg(800, 1200, 0x01);
    const p2Bytes = makeMinimalBaselineJpeg(800, 1200, 0x02);
    const p10Bytes = makeMinimalBaselineJpeg(800, 1200, 0x10);
    const junkBytes = new TextEncoder().encode("not an image");

    const archiveBlob = buildZipBlob(
      [
        { name: "ch01/p10.jpg", bytes: p10Bytes },
        { name: "__MACOSX/ch01/._p1.jpg", bytes: p1Bytes },
        { name: "ch01/.DS_Store", bytes: junkBytes },
        { name: "ch01/ComicInfo.xml", bytes: junkBytes },
        { name: "ch01/p2.jpg", bytes: p2Bytes },
        { name: "ch01/p1.jpg", bytes: p1Bytes },
        { name: "ch01/.hidden.png", bytes: p1Bytes },
      ],
      { mimeType: "application/vnd.comicbook+zip" },
    );
    const archiveBytes = await blobToUint8Array(archiveBlob);

    const book = loadZipBookFromBytes(archiveBytes, "OnePiece_Vol01.cbz");
    expect(book.sourceKind).toBe("cbz");
    expect(book.title).toBe("OnePiece_Vol01");
    expect(book.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);
    expect(book.pages.map((p) => p.path)).toEqual([
      "ch01/p1.jpg",
      "ch01/p2.jpg",
      "ch01/p10.jpg",
    ]);

    // Lazy extraction on demand
    const dataUrlPage2 = await book.loadPageDataUrl(1);
    expect(dataUrlPage2).toBe(bytesToDataUrl(p2Bytes, "image/jpeg"));

    const dataUrlPage10 = await book.loadPageDataUrl(2);
    expect(dataUrlPage10).toBe(bytesToDataUrl(p10Bytes, "image/jpeg"));

    await book.dispose();
    await expect(book.loadPageDataUrl(0)).rejects.toThrow(/disposed/i);
  });

  it("loads multi-image files / folders in natural order and skips hidden/non-image entries", async () => {
    const img2 = makeMinimalBaselineJpeg(600, 900, 0x22);
    const img10 = makeMinimalBaselineJpeg(600, 900, 0xaa);
    const img1 = makeMinimalBaselineJpeg(600, 900, 0x11);

    const inputs = [
      makeFileWithBytes(img10, "p10.jpg", "image/jpeg", "Vol03/p10.jpg"),
      makeFileWithBytes(
        new TextEncoder().encode("notes"),
        "readme.txt",
        "text/plain",
        "Vol03/readme.txt",
      ),
      makeFileWithBytes(img2, "p2.jpg", "image/jpeg", "Vol03/p2.jpg"),
      makeFileWithBytes(img1, "._p1.jpg", "image/jpeg", "__MACOSX/Vol03/._p1.jpg"),
      makeFileWithBytes(img1, "p1.jpg", "image/jpeg", "Vol03/p1.jpg"),
    ];

    const book = loadImageFilesBook(inputs);
    expect(book.sourceKind).toBe("images");
    expect(book.title).toBe("Vol03");
    expect(book.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);

    const firstDataUrl = await book.loadPageDataUrl(0);
    expect(firstDataUrl).toBe(bytesToDataUrl(img1, "image/jpeg"));

    // Also test smart dispatch via loadStudioBookFromFiles
    const viaSmart = await loadStudioBookFromFiles(inputs);
    expect(viaSmart.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);

    await book.dispose();
    await viaSmart.dispose();
  });

  it("computes crisp PDF render scale targeting ~1500px width while capping large-pt PDFs and thumbnails", () => {
    // Standard manga page 600x850 pt -> target width 1500 -> scale 2.5 => 1500x2125 <= 2200
    const stdScale = computePdfRenderScale(600, 850);
    expect(Math.round(600 * stdScale)).toBe(1500);
    expect(850 * stdScale).toBeLessThanOrEqual(2200);

    // Ultra-tall webtoon PDF page 600x1800 -> capped at maxDim 2200
    const tallScale = computePdfRenderScale(600, 1800);
    expect(Math.round(1800 * tallScale)).toBe(2200);

    // Large-pt PDF thumbnail (2000x3000 pt, maxDim 360) must NOT clamp upward to 0.25
    const largeThumbScale = computePdfRenderScale(2000, 3000, 240, 360);
    expect(Math.round(3000 * largeThumbScale)).toBeLessThanOrEqual(360);
    expect(largeThumbScale).toBeCloseTo(0.12, 4);
  });

  it("filters __MACOSX/._book.cbz before archive detection in loadStudioBookFromFiles", async () => {
    const p1Bytes = makeMinimalBaselineJpeg(600, 900, 0x11);
    const validCbzBlob = buildZipBlob([{ name: "001.jpg", bytes: p1Bytes }], {
      mimeType: "application/vnd.comicbook+zip",
    });
    const validCbzBytes = await blobToUint8Array(validCbzBlob);
    const corruptAppleDouble = new Uint8Array([0x00, 0x05, 0x16, 0x07]);

    const book = await loadStudioBookFromFiles([
      makeFileWithBytes(
        corruptAppleDouble,
        "._book.cbz",
        "application/vnd.comicbook+zip",
        "__MACOSX/._book.cbz",
      ),
      makeFileWithBytes(
        validCbzBytes,
        "book.cbz",
        "application/vnd.comicbook+zip",
        "book.cbz",
      ),
    ]);

    expect(book.sourceKind).toBe("cbz");
    expect(book.title).toBe("book");
    expect(book.pages).toHaveLength(1);
    await book.dispose();
  });
});

describe("Local Manga Studio — Export (ZIP / CBZ / PDF)", () => {
  it("exports translated pages alongside clean original wordless pages into valid .zip, .cbz, and .pdf", async () => {
    const orig1 = makeMinimalBaselineJpeg(800, 1100, 0x11);
    const orig2Wordless = makeMinimalBaselineJpeg(800, 1100, 0x22);
    const orig3 = makeMinimalBaselineJpeg(800, 1100, 0x33);
    const translated1 = makeMinimalBaselineJpeg(800, 1100, 0xa1);
    const translated3 = makeMinimalBaselineJpeg(800, 1100, 0xa3);

    const book = loadImageFilesBook([
      makeFileWithBytes(orig1, "p1.jpg", "image/jpeg", "TestManga/p1.jpg"),
      makeFileWithBytes(orig2Wordless, "p2.jpg", "image/jpeg", "TestManga/p2.jpg"),
      makeFileWithBytes(orig3, "p3.jpg", "image/jpeg", "TestManga/p3.jpg"),
    ]);

    const states = new Map<number, StudioPageState>([
      [
        0,
        {
          ...createInitialPageState(),
          status: "translated",
          translatedDataUrl: bytesToDataUrl(translated1, "image/jpeg"),
          translatedCount: 3,
        },
      ],
      [
        1,
        {
          ...createInitialPageState(),
          status: "wordless",
          translatedCount: 0,
        },
      ],
      [
        2,
        {
          ...createInitialPageState(),
          status: "translated",
          translatedDataUrl: bytesToDataUrl(translated3, "image/jpeg"),
          translatedCount: 2,
        },
      ],
    ]);

    // 1. CBZ export
    const cbzRes = await exportStudioBook(book, states, "cbz");
    expect(cbzRes.filename).toBe("TestManga.cbz");
    expect(cbzRes.blob.type).toBe("application/vnd.comicbook+zip");
    expect(cbzRes.pageCount).toBe(3);
    expect(cbzRes.translatedPageCount).toBe(2);

    const cbzEntries = await readZipEntries(await blobToUint8Array(cbzRes.blob));
    expect(Array.from(cbzEntries.keys())).toEqual(["001.jpg", "002.jpg", "003.jpg"]);
    expect(cbzEntries.get("001.jpg")).toEqual(translated1);
    expect(cbzEntries.get("002.jpg")).toEqual(orig2Wordless); // Wordless page keeps clean original!
    expect(cbzEntries.get("003.jpg")).toEqual(translated3);

    // 2. ZIP export
    const zipRes = await exportStudioBook(book, states, "zip");
    expect(zipRes.filename).toBe("TestManga.zip");
    expect(zipRes.blob.type).toBe("application/zip");
    const zipEntries = await readZipEntries(await blobToUint8Array(zipRes.blob));
    expect(zipEntries.size).toBe(3);

    // 3. PDF export (baseline JPEG fast-path, accurate 2-phase progress)
    const pdfProgress: Array<[number, number]> = [];
    const pdfRes = await exportStudioBook(book, states, "pdf", {
      onProgress: (done, total) => pdfProgress.push([done, total]),
    });
    expect(pdfRes.filename).toBe("TestManga.pdf");
    expect(pdfRes.blob.type).toBe("application/pdf");
    expect(pdfProgress).toEqual([
      [1, 6],
      [2, 6],
      [3, 6],
      [4, 6],
      [5, 6],
      [6, 6],
    ]);
    const pdfBytes = await blobToUint8Array(pdfRes.blob);
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("/Count 3");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);

    await book.dispose();
  });
});

describe("Local Manga Studio — Translation Bridge & Zero-Cost Bubble Re-render", () => {
  it("sends byok_translate_manga_image with includeEditableData and normalizes editableBoxes", async () => {
    const sendMock = vi.fn(async (msg: Record<string, unknown>) => {
      expect(msg.type).toBe("byok_translate_manga_image");
      expect(msg.includeEditableData).toBe(true);
      expect(msg.bypassCache).toBe(true);
      expect(msg.pageUrl).toBe("local://manga-studio/book-42");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,AAAA",
        translatedCount: 2,
        editableBoxes: [
          {
            x: 100,
            y: 200,
            w: 120,
            h: 180,
            text: "你好世界",
            originalText: "こんにちは世界",
            direction: "vertical",
            bgColor: "rgb(255,255,255)",
            textColor: "rgb(18,18,18)",
            isSolidBg: true,
            fontScale: 1.1,
          },
          {
            bounding: [300, 50, 200, 90],
            translatedText: "第二句",
            originalText: "二つ目",
            orientation: "horizontal",
          },
        ],
      };
    });

    const outcome = await translateStudioPage({
      bookId: "book-42",
      pageKey: "local://manga-studio/book-42/1/p1.jpg",
      pageOrder: 0,
      imageDataUrl: "data:image/jpeg;base64,BBBB",
      bypassCache: true,
      sendMessage: sendMock,
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.status).toBe("translated");
      expect(outcome.editableBoxes).toHaveLength(2);
      expect(outcome.editableBoxes[0]).toMatchObject({
        x: 100,
        y: 200,
        w: 120,
        h: 180,
        text: "你好世界",
        originalText: "こんにちは世界",
        direction: "vertical",
        fontScale: 1.1,
      });
      expect(outcome.editableBoxes[1]).toMatchObject({
        x: 300,
        y: 50,
        w: 200,
        h: 90,
        text: "第二句",
        direction: "horizontal",
        fontScale: 1.0,
      });
    }
  });

  it("runs batch translation with bounded concurrency and supports AbortController cancellation", async () => {
    const pages = Array.from({ length: 6 }, (_, i) =>
      makeFileWithBytes(
        makeMinimalBaselineJpeg(400, 600, i + 1),
        `p${i + 1}.jpg`,
        "image/jpeg",
      ),
    );
    const book = loadImageFilesBook(pages);
    const controller = new AbortController();

    let active = 0;
    let peakActive = 0;
    let calls = 0;

    const sendMock = vi.fn(async (msg: Record<string, unknown>) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      if (calls >= 2) {
        controller.abort();
      }
      return {
        ok: true,
        dataUrl: String(msg.imageDataUrl),
        translatedCount: 1,
        editableBoxes: [],
      };
    });

    const summary = await runBatchPageTranslation({
      book,
      pageIndices: [0, 1, 2, 3, 4, 5],
      concurrency: 2,
      signal: controller.signal,
      sendMessage: sendMock,
    });

    expect(peakActive).toBeLessThanOrEqual(2);
    expect(summary.cancelled).toBe(true);
    expect(summary.done).toBeLessThan(6);
    await book.dispose();
  });

  it("updates bubble edits immutably and re-renders locally via renderPageBoxes with ZERO API calls", async () => {
    const initial = normalizeEditableBoxes([
      {
        id: "b1",
        x: 40,
        y: 60,
        w: 110,
        h: 220,
        text: "旧译文",
        originalText: "元のセリフ",
        direction: "auto",
        bgColor: "rgb(255,255,255)",
        textColor: "rgb(18,18,18)",
        isSolidBg: true,
        fontScale: 1.0,
      },
      {
        id: "b2",
        x: 240,
        y: 80,
        w: 180,
        h: 70,
        text: "保持不变",
        originalText: "そのまま",
        direction: "horizontal",
        fontScale: 1.0,
      },
    ]);

    const edited = updateBubbleInList(initial, "b1", {
      text: "精修后的新译文",
      direction: "vertical",
      fontScale: 1.25,
    });

    // Immutability check
    expect(initial[0]!.text).toBe("旧译文");
    expect(edited[0]!.text).toBe("精修后的新译文");
    expect(edited[0]!.direction).toBe("vertical");
    expect(edited[0]!.fontScale).toBe(1.25);

    // Mock canvas & renderer to verify exact local zero-API renderPageBoxes invocation
    const renderedCalls: Array<{
      boxes: MangaRendererBoxInput[];
      options: Record<string, unknown> | undefined;
    }> = [];
    const mockRenderer: MangaRendererLike = {
      renderPageBoxes(_ctx, boxes, getColorsFn, options) {
        // Trigger color callback to verify bgColor/textColor forwarding
        for (const box of boxes) {
          const colors = getColorsFn(box);
          expect(colors.primary).toBeTruthy();
          expect(colors.secondary).toBeTruthy();
        }
        renderedCalls.push({ boxes, options });
      },
    };

    const fakeCanvas = {
      width: 800,
      height: 1200,
      toDataURL: vi.fn(() => "data:image/webp;base64,UkVSRU5ERVJFRA=="),
    } as unknown as HTMLCanvasElement;
    const fakeCtx = { canvas: fakeCanvas } as unknown as CanvasRenderingContext2D;

    const result = await rerenderPageWithBubbles(
      "data:image/jpeg;base64,T1JJRw==",
      edited,
      {
        dir: "horizontal",
        fontFamily: "rounded",
        fontScale: 1.0,
        renderer: mockRenderer,
        decodeToCanvas: async () => ({ canvas: fakeCanvas, ctx: fakeCtx }),
      },
    );

    expect(result.dataUrl).toBe("data:image/webp;base64,UkVSRU5ERVJFRA==");
    expect(result.renderedCount).toBe(2);
    // Canvas zeroed after export to prevent GPU/RAM leaks
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);

    // Single holistic renderPageBoxes pass with per-box fontScale carried on each box
    expect(renderedCalls).toHaveLength(1);
    const call = renderedCalls[0]!;
    expect(call.boxes).toHaveLength(2);
    expect(call.boxes[0]?.translatedText).toBe("精修后的新译文");
    expect(call.boxes[0]?.orientation).toBe("vertical");
    expect(call.boxes[0]?.fontScale).toBe(1.25);
    expect(call.boxes[1]?.fontScale).toBe(1.0);
    // Because a bubble explicitly asked for vertical while page dir was horizontal, dir is elevated to "auto"
    expect(call.options?.dir).toBe("auto");
    expect(call.options?.fontScale).toBe(1.0);
  });

  it("localizes studio UI strings across zh-CN, en, zh-TW, and ja", () => {
    expect(studioT("rerenderNow", {}, "zh-CN")).toBe("重新嵌字");
    expect(studioT("rerenderNow", {}, "en")).toBe("Re-render");
    expect(studioT("rerenderNow", {}, "zh-TW")).toBe("重新嵌字");
    expect(studioT("rerenderNow", {}, "ja")).toBe("再写植");
    expect(studioT("retryFailed", { count: 3 }, "en")).toBe("Retry Failed (3)");
  });
});
