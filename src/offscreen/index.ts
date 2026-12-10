/**
 * MV3 Offscreen Document for local RT-DETR v4-s INT8 detection,
 * Big-3 Vision LLM translation (OpenAI / Claude / Gemini),
 * IndexedDB caching, and high-res Canvas manga rendering.
 */

import "../manga/manga-vision.js";
import "../manga/manga-renderer.js";
import { calcIoU, detectTextBoxes } from "../manga/detector";

interface VisionCfg {
  providerKind: "openai-compatible" | "claude" | "gemini";
  apiUrl: string;
  key: string;
  model: string;
  targetLang: string;
  reasoningEffort: string;
  mangaGlossary: string;
}

interface RenderOptions {
  dir: "vertical" | "horizontal";
  fontFamily: string;
  customFont: string;
  fontScale: number;
}

interface TranslateMangaRequest {
  type: "byok_offscreen_translate_manga";
  imageDataUrl: string;
  visionCfg: VisionCfg;
  renderOpts: RenderOptions;
  meta?: {
    pageUrl?: string;
    pageOrder?: number;
  };
}

interface PurgeMangaCacheRequest {
  type: "byok_offscreen_purge_manga_cache";
  maxAgeMs?: number;
}

interface MangaVisionGlobal {
  runMangaOcrPipeline(
    ctx: CanvasRenderingContext2D,
    boxes: unknown[],
    iouFn: (a: [number, number, number, number], b: [number, number, number, number]) => number,
    meta?: Record<string, unknown>,
  ): Promise<{ ocrTime: number; boxesWithText: Array<Record<string, unknown>> }>;
  purgeVisionCache(maxAgeMs?: number): Promise<{ ok: boolean; removed: number }>;
}

interface MangaRendererGlobal {
  renderPageBoxes(
    ctx: CanvasRenderingContext2D,
    boxes: Array<Record<string, unknown>>,
    getColorsFn: (box: { bounding: [number, number, number, number] }) => {
      primary: string;
      secondary: string;
    },
    options: Record<string, unknown>,
  ): void;
}

function sampleEdgeBgColor(
  ctx: CanvasRenderingContext2D,
  box: { bounding: [number, number, number, number] },
): { primary: string; secondary: string } {
  try {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const [bx, by, bw, bh] = box.bounding;
    const x0 = Math.max(0, Math.floor(bx));
    const y0 = Math.max(0, Math.floor(by));
    const rw = Math.min(cw - x0, Math.max(2, Math.ceil(bw)));
    const rh = Math.min(ch - y0, Math.max(2, Math.ceil(bh)));
    const data = ctx.getImageData(x0, y0, rw, rh).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    const samplePx = (px: number, py: number) => {
      const o = (py * rw + px) * 4;
      rSum += data[o]!;
      gSum += data[o + 1]!;
      bSum += data[o + 2]!;
      count++;
    };

    const stepX = Math.max(1, Math.floor(rw / 16));
    const stepY = Math.max(1, Math.floor(rh / 16));
    for (let x = 0; x < rw; x += stepX) {
      samplePx(x, 0);
      samplePx(x, rh - 1);
    }
    for (let y = 1; y < rh - 1; y += stepY) {
      samplePx(0, y);
      samplePx(rw - 1, y);
    }

    if (!count) return { primary: "#ffffff", secondary: "#111111" };
    const r = Math.round(rSum / count);
    const g = Math.round(gSum / count);
    const b = Math.round(bSum / count);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const toHex = (n: number) => n.toString(16).padStart(2, "0");
    const primary = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    const secondary = lum < 128 ? "#f8fafc" : "#111111";
    return { primary, secondary };
  } catch {
    return { primary: "#ffffff", secondary: "#111111" };
  }
}

async function decodeImageToCanvas(
  dataUrl: string,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Image decode failed in offscreen"));
    el.src = dataUrl;
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, ctx };
}

async function handleTranslateManga(req: TranslateMangaRequest) {
  const t0 = performance.now();
  const { canvas, ctx } = await decodeImageToCanvas(req.imageDataUrl);
  try {
    const boxes = await detectTextBoxes(canvas, 0.35);
    const vision = (globalThis as unknown as { BYOKMangaVision?: MangaVisionGlobal })
      .BYOKMangaVision;
    const renderer = (
      globalThis as unknown as { BYOKMangaRenderer?: MangaRendererGlobal }
    ).BYOKMangaRenderer;
    if (!vision || !renderer) {
      throw new Error("Manga vision/renderer runtime not loaded");
    }

    const ocrRes = await vision.runMangaOcrPipeline(ctx, boxes, calcIoU, {
      ...(req.meta ?? {}),
      visionCfg: req.visionCfg,
    });

    const boxesWithText = ocrRes.boxesWithText || [];
    if (boxesWithText.length > 0) {
      renderer.renderPageBoxes(
        ctx,
        boxesWithText,
        (b) => sampleEdgeBgColor(ctx, b),
        {
          dir: req.renderOpts.dir || "vertical",
          fontFamily: req.renderOpts.fontFamily || "source-han",
          customFont: req.renderOpts.customFont || "",
          fontScale: req.renderOpts.fontScale || 1.0,
          align: "center",
          isRtl: false,
        },
      );
    }

    // Use WebP (0.92) for smaller transfer payload with lossless-like text crispness; fallback to JPEG
    let renderedDataUrl = "";
    try {
      renderedDataUrl = canvas.toDataURL("image/webp", 0.92);
    } catch {
      renderedDataUrl = "";
    }
    if (!renderedDataUrl || !renderedDataUrl.startsWith("data:image/webp")) {
      renderedDataUrl = canvas.toDataURL("image/jpeg", 0.92);
    }

    return {
      ok: true,
      dataUrl: renderedDataUrl,
      boxCount: boxes.length,
      translatedCount: boxesWithText.length,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  const typed = msg as TranslateMangaRequest | PurgeMangaCacheRequest;

  if (typed.type === "byok_offscreen_translate_manga") {
    void handleTranslateManga(typed)
      .then((res) => sendResponse(res))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (typed.type === "byok_offscreen_purge_manga_cache") {
    const vision = (globalThis as unknown as { BYOKMangaVision?: MangaVisionGlobal })
      .BYOKMangaVision;
    if (!vision?.purgeVisionCache) {
      sendResponse({ ok: true, removed: 0 });
      return false;
    }
    void vision
      .purgeVisionCache(typed.maxAgeMs ?? 0)
      .then((res) => sendResponse(res))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  return false;
});
