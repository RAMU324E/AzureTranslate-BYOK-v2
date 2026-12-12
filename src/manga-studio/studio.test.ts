import { h, render } from "preact";
import { describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    sendMessage: vi.fn(async () => undefined),
  },
  storage: {
    local: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => undefined),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { buildZipBlob, readZipEntries } from "../shared/zip";
import { studioT } from "./i18n";
import {
  formatSinglePageTranslateNotice,
  getInitialInspectorOpen,
  MangaStudioApp,
  STUDIO_ARCHIVE_ACCEPT,
  STUDIO_IMAGE_ACCEPT,
  STUDIO_MOBILE_BREAKPOINT_PX,
} from "./index";
import {
  bytesToDataUrl,
  computePdfRenderScale,
  isSupportedMangaImagePath,
  loadImageFilesBook,
  loadStudioBookFromFiles,
  loadZipBookFromBytes,
  mimeTypeForPath,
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

describe("Local Manga Studio — Desktop & Mobile UX Polish", () => {
  it("separates archive/PDF inputs (zero image types) from image inputs (no image/*) to avoid Android camera prompt", () => {
    const archiveTokens = STUDIO_ARCHIVE_ACCEPT.split(",");
    const imageTokens = STUDIO_IMAGE_ACCEPT.split(",");

    // Archive/PDF accept must contain ONLY archive/PDF types and ZERO image/* or image extensions
    expect(archiveTokens).toEqual([
      ".zip",
      ".cbz",
      ".pdf",
      "application/zip",
      "application/x-cbz",
      "application/pdf",
    ]);
    expect(STUDIO_ARCHIVE_ACCEPT).not.toContain("image/");
    for (const imgExt of [
      ".png",
      ".jpg",
      ".jpeg",
      ".webp",
      ".gif",
      ".bmp",
      ".avif",
    ]) {
      expect(archiveTokens).not.toContain(imgExt);
    }

    // Image accept must contain all loader.ts image extensions and NO image/* wildcard
    expect(STUDIO_IMAGE_ACCEPT).not.toContain("image/*");
    for (const ext of [
      ".png",
      ".jpg",
      ".jpeg",
      ".webp",
      ".gif",
      ".bmp",
      ".avif",
    ]) {
      expect(imageTokens).toContain(ext);
      expect(isSupportedMangaImagePath(`ch01/page${ext}`)).toBe(true);
      expect(mimeTypeForPath(`ch01/page${ext}`)).toMatch(/^image\//);
    }
    expect(mimeTypeForPath("ch01/page.bmp")).toBe("image/bmp");

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const openArchive = host.querySelector<HTMLInputElement>("#studio-open-files");
      const dropArchive = host.querySelector<HTMLInputElement>("#studio-drop-files");
      const openImages = host.querySelector<HTMLInputElement>("#studio-open-images");
      const dropImages = host.querySelector<HTMLInputElement>("#studio-drop-images");
      const openFolder = host.querySelector<HTMLInputElement>("#studio-open-folder");
      const dropFolder = host.querySelector<HTMLInputElement>("#studio-drop-folder");

      expect(openArchive?.getAttribute("accept")).toBe(STUDIO_ARCHIVE_ACCEPT);
      expect(dropArchive?.getAttribute("accept")).toBe(STUDIO_ARCHIVE_ACCEPT);
      expect(openImages?.getAttribute("accept")).toBe(STUDIO_IMAGE_ACCEPT);
      expect(dropImages?.getAttribute("accept")).toBe(STUDIO_IMAGE_ACCEPT);

      for (const archiveInput of [openArchive, dropArchive]) {
        const accept = archiveInput?.getAttribute("accept") ?? "";
        expect(accept).not.toContain("image/");
        for (const imgExt of imageTokens) {
          expect(accept).not.toContain(imgExt);
        }
      }
      for (const imageInput of [openImages, dropImages]) {
        const accept = imageInput?.getAttribute("accept") ?? "";
        expect(accept).not.toContain("image/*");
      }

      // Directory pickers keep folder attributes intact without accept filtering
      expect(openFolder?.hasAttribute("webkitdirectory")).toBe(true);
      expect(dropFolder?.hasAttribute("webkitdirectory")).toBe(true);
      expect(openFolder?.getAttribute("accept")).toBeNull();
      expect(dropFolder?.getAttribute("accept")).toBeNull();
    } finally {
      render(null, host);
      host.remove();
    }
  });

  it("defaults Bubble Inspector to closed on narrow/mobile viewports (< 960px) and open on desktop (>= 960px)", () => {
    expect(STUDIO_MOBILE_BREAKPOINT_PX).toBe(960);

    // Mobile / narrow viewports -> closed
    expect(getInitialInspectorOpen({ innerWidth: 360 })).toBe(false);
    expect(getInitialInspectorOpen({ innerWidth: 959 })).toBe(false);
    expect(
      getInitialInspectorOpen({
        innerWidth: 1024,
        matchMedia: (q) => ({ matches: q === "(max-width: 959px)" }),
      }),
    ).toBe(false);

    // Desktop viewports -> open
    expect(getInitialInspectorOpen({ innerWidth: 960 })).toBe(true);
    expect(getInitialInspectorOpen({ innerWidth: 1280 })).toBe(true);
    expect(
      getInitialInspectorOpen({
        innerWidth: 1280,
        matchMedia: () => ({ matches: false }),
      }),
    ).toBe(true);

    // Non-DOM fallback -> open
    expect(getInitialInspectorOpen(undefined)).toBe(true);
  });

  it("renders inspector collapsed on 360px mobile viewport and allows toggling open/closed", async () => {
    const prevInnerWidth = window.innerWidth;
    const prevMatchMedia = window.matchMedia;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 360,
    });
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 959px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images");
      expect(input).not.toBeNull();

      const imgBytes = makeMinimalBaselineJpeg(400, 600, 0x11);
      const { file } = makeFileWithBytes(imgBytes, "p1.jpg", "image/jpeg");
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      // Wait for async loadStudioBookFromFiles + re-render
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      // Inspector should default to CLOSED on 360px viewport
      expect(host.querySelector(".studio-inspector")).toBeNull();

      // Sidebar meta displays count and format badge with dedicated spaced elements
      expect(host.querySelector(".studio-sidebar-count")).not.toBeNull();
      expect(host.querySelector(".studio-sidebar-format")?.textContent).toBe(
        "IMAGES",
      );

      // Toggling toolbar button opens inspector; clicking close button collapses it again
      const toggleBtn = host.querySelector<HTMLButtonElement>(
        '.studio-toolbar-right button[aria-pressed="false"]',
      );
      expect(toggleBtn).not.toBeNull();
      toggleBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-inspector")).not.toBeNull();
      });

      const closeBtn = host.querySelector<HTMLButtonElement>(
        ".studio-inspector-header button",
      );
      expect(closeBtn).not.toBeNull();
      closeBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-inspector")).toBeNull();
      });
    } finally {
      render(null, host);
      host.remove();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: prevInnerWidth,
      });
      window.matchMedia = prevMatchMedia;
    }
  });

  it("formats localized single-page translate and force re-translate notices for zh-CN, en, zh-TW, and ja", () => {
    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 5 },
        "zh-CN",
      ),
    ).toEqual({
      kind: "success",
      text: "单页强制重翻完成（5 处气泡）",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 5 },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "Single-page force re-translate done (5 bubbles)",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 3 },
        "zh-CN",
      ),
    ).toEqual({
      kind: "success",
      text: "单页翻译完成（3 处气泡）",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 3 },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "Page translation complete (3 bubbles)",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "wordless", bypassCache: true },
        "zh-CN",
      ),
    ).toEqual({
      kind: "info",
      text: "本页未检测到需要翻译的文字",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "wordless", bypassCache: false },
        "en",
      ),
    ).toEqual({
      kind: "info",
      text: "No translatable text detected on this page",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "error", bypassCache: true, error: "Quota exceeded" },
        "en",
      ),
    ).toEqual({
      kind: "error",
      text: "Single-page force re-translate failed: Quota exceeded",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "error", bypassCache: false, error: "网络超时" },
        "zh-CN",
      ),
    ).toEqual({
      kind: "error",
      text: "单页翻译失败：网络超时",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 2 },
        "zh-TW",
      ).text,
    ).toBe("單頁強制重翻完成（2 處氣泡）");

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 2 },
        "ja",
      ).text,
    ).toBe("単ページ翻訳完了（吹き出し 2 箇所）");
  });

  it("clears stale banner on start and updates status banner after single-page translate and force re-translate", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    let resolveSecondCall: ((value: unknown) => void) | null = null;
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,AAAA",
        translatedCount: 2,
        editableBoxes: [
          { x: 10, y: 10, w: 80, h: 40, text: "第一句", originalText: "one" },
          { x: 10, y: 60, w: 80, h: 40, text: "第二句", originalText: "two" },
        ],
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondCall = resolve;
          }),
      );

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-files");
      const imgBytes = makeMinimalBaselineJpeg(400, 600, 0x11);
      const { file } = makeFileWithBytes(imgBytes, "p1.jpg", "image/jpeg");
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      // Trigger normal single-page translate
      const getSingleBtn = () =>
        host.querySelector<HTMLButtonElement>(
          ".studio-stage-bar .studio-stage-group:last-child > button.ui-button",
        );

      const translateBtn = getSingleBtn();
      expect(translateBtn).not.toBeNull();
      translateBtn!.click();

      await vi.waitFor(() => {
        const banner = host.querySelector(".studio-banner");
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toMatch(/2/);
      });
      expect(sendMessage).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          type: "byok_translate_manga_image",
          bypassCache: false,
        }),
      );

      // Trigger force re-translate -> stale notice must clear immediately while in-flight
      const forceBtn = getSingleBtn();
      expect(forceBtn).not.toBeNull();
      forceBtn!.click();

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner")).toBeNull();
      });
      expect(resolveSecondCall).not.toBeNull();

      // Resolve force re-translate with 4 bubbles -> updated completion notice shown
      resolveSecondCall!({
        ok: true,
        dataUrl: "data:image/webp;base64,BBBB",
        translatedCount: 4,
        editableBoxes: [],
      });

      await vi.waitFor(() => {
        const banner = host.querySelector(".studio-banner");
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toMatch(/4/);
      });
      expect(sendMessage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          type: "byok_translate_manga_image",
          bypassCache: true,
        }),
      );
    } finally {
      render(null, host);
      host.remove();
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });
});
