/**
 * Clean-room BYOK Manga & Image Visual Translation Content Feature.
 * - Sleek blue `M` floating button on built-in, custom, and auto-detected manga chapters
 * - Smart chapter discovery, cover-grid exclusion, 9 lazy-src attrs, weighted tall-webtoon concurrency
 * - Right-click "翻译图片 / 还原图片" on ANY website (including overlay-wrapped images)
 * - Viewport-gated centered loading spinner (guaranteed cleanup on finish/error)
 * - Alt-hold instant original image peek
 */

import "../../../manga/manga-page-helper.js";
import {
  getMangaSiteSelectorRules,
  isInvalidMangaImageSrc,
  matchMangaHost,
} from "../../../shared/manga-sites";
import type { FeatureContext } from "../context";

interface MangaPageHelperApi {
  discoverMangaImagesSmart(root?: Document | Element): HTMLImageElement[];
  isAutoDetectedMangaPage(): boolean;
  getLazyImageSrc(img: HTMLImageElement): string | { src?: string };
  resolveContextImageTarget(srcUrl?: string): HTMLImageElement | null;
  mountFixedImageSpinner(
    img: HTMLImageElement,
    spinnerEl: HTMLElement,
    boxW?: number,
    boxH?: number,
  ): boolean;
  resolvePreloadRootMargin(scope?: string): string;
  resolveMangaConcurrency(val?: number): number;
  acquireMangaSlot(
    order?: number,
    maxConcurrency?: number,
    isPriority?: boolean,
    ele?: HTMLImageElement | null,
  ): Promise<(() => void) | null>;
  cancelQueuedMangaSlots(): void;
}

interface ImageRecord {
  origSrc: string;
  origSrcset: string;
  translatedUrl: string;
  active: boolean;
}

const imageRecords = new WeakMap<HTMLImageElement, ImageRecord>();
const pageUrlCache = new Map<string, string>();
const inFlightImgs = new WeakSet<HTMLImageElement>();

function getHelper(): MangaPageHelperApi | undefined {
  return (
    globalThis as unknown as { BYOKMangaPageHelper?: MangaPageHelperApi }
  ).BYOKMangaPageHelper;
}

function showToast(text: string, isError = false): void {
  const prev = document.querySelector('[data-byok="manga-toast"]');
  prev?.remove();
  const el = document.createElement("div");
  el.dataset.byok = "manga-toast";
  el.textContent = text;
  el.style.cssText = [
    "position:fixed",
    "bottom:24px",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:2147483647",
    "max-width:420px",
    "padding:9px 16px",
    "border-radius:9px",
    "font:500 13px/1.45 system-ui,'PingFang SC',sans-serif",
    "color:#f8fbff",
    isError
      ? "background:rgba(180,55,48,0.94)"
      : "background:rgba(25,38,64,0.92)",
    "box-shadow:0 8px 24px rgba(10,20,40,0.28)",
    "pointer-events:none",
    "transition:opacity 180ms ease",
  ].join(";");
  document.documentElement.append(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    window.setTimeout(() => el.remove(), 220);
  }, 3200);
}

function getRealImageUrl(img: HTMLImageElement): string {
  const helper = getHelper();
  const lazy = helper?.getLazyImageSrc?.(img);
  const lazyUrl = typeof lazy === "string" ? lazy : lazy?.src;
  if (lazyUrl) return lazyUrl;
  return img.currentSrc || img.src || "";
}

function createImageSpinner(img: HTMLImageElement): (() => void) | null {
  const helper = getHelper();
  if (!helper?.mountFixedImageSpinner) return null;
  const spinner = document.createElement("div");
  spinner.dataset.byokSpinner = "1";
  spinner.style.cssText = [
    "display:flex",
    "flex-direction:column",
    "align-items:center",
    "justify-content:center",
    "gap:6px",
    "width:92px",
    "height:74px",
    "border-radius:12px",
    "background:rgba(18,24,36,0.82)",
    "color:#f1f5f9",
    "font:500 12px/1.2 system-ui,'PingFang SC',sans-serif",
    "box-shadow:0 8px 24px rgba(0,0,0,0.32)",
    "backdrop-filter:blur(4px)",
    "pointer-events:none",
    "z-index:2147483645",
  ].join(";");
  spinner.innerHTML =
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#78a8ff" stroke-width="2.6" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.85s" repeatCount="indefinite"/></path></svg><span>识别中…</span>';
  const mounted = helper.mountFixedImageSpinner(img, spinner, 92, 74);
  if (!mounted) {
    spinner.remove();
    return null;
  }
  return () => {
    try {
      spinner.remove();
    } catch {
      // ignore
    }
  };
}

/** Try fast same-origin canvas capture first (for blob:/canvas-readable images), fallback to background anti-hotlink fetch. */
function tryCaptureDataUrlLocally(img: HTMLImageElement): string {
  try {
    const src = img.currentSrc || img.src || "";
    if (src.startsWith("data:image/")) return src;
    if (!img.complete || img.naturalWidth < 16 || img.naturalHeight < 16) {
      return "";
    }
    // Always let background fetch cross-origin URLs (faster & avoids tainted canvas)
    if (src.startsWith("http://") || src.startsWith("https://")) {
      const u = new URL(src, window.location.href);
      if (u.origin !== window.location.origin) return "";
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(img, 0, 0);
    const out = c.toDataURL("image/jpeg", 0.92);
    c.width = 0;
    c.height = 0;
    return out;
  } catch {
    return "";
  }
}

function applyTranslatedImage(img: HTMLImageElement, translatedUrl: string): void {
  const existing = imageRecords.get(img);
  const origSrc = existing?.origSrc ?? img.getAttribute("src") ?? img.src ?? "";
  const origSrcset = existing?.origSrcset ?? img.getAttribute("srcset") ?? "";
  imageRecords.set(img, {
    origSrc,
    origSrcset,
    translatedUrl,
    active: true,
  });
  img.dataset.byokTranslated = "1";
  if (origSrcset) img.removeAttribute("srcset");
  img.src = translatedUrl;
}

function restoreOriginalImage(img: HTMLImageElement): boolean {
  const rec = imageRecords.get(img);
  if (!rec || !rec.active) return false;
  rec.active = false;
  delete img.dataset.byokTranslated;
  if (rec.origSrcset) {
    img.setAttribute("srcset", rec.origSrcset);
  }
  img.src = rec.origSrc;
  return true;
}

export function initManga(ctx: FeatureContext): () => void {
  if (!ctx.config.manga?.enabled) return () => undefined;

  let disposed = false;
  let chapterActive = false;
  let chapterRunId = 0;
  let activeCount = 0;
  let doneCount = 0;
  let totalCount = 0;
  let chapterObserver: IntersectionObserver | null = null;
  let domObserver: MutationObserver | null = null;
  let trackedImages: HTMLImageElement[] = [];
  let buttonHost: HTMLDivElement | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let badgeEl: HTMLSpanElement | null = null;

  // Alt-hold original peek state
  let lastPointerX = 0;
  let lastPointerY = 0;
  let peekingImg: HTMLImageElement | null = null;
  const siteSelectorRules = getMangaSiteSelectorRules(window.location.hostname);

  const updateButtonUi = (): void => {
    if (!buttonEl || !badgeEl) return;
    buttonEl.setAttribute("aria-pressed", String(chapterActive));
    buttonEl.dataset.busy = activeCount > 0 ? "1" : "0";
    if (activeCount > 0 && totalCount > 0) {
      badgeEl.textContent = `${doneCount}/${totalCount}`;
      badgeEl.hidden = false;
    } else {
      badgeEl.hidden = true;
    }
  };

  const translateSingleImage = async (
    img: HTMLImageElement,
    options: { pageOrder: number; isPriority: boolean },
  ): Promise<boolean> => {
    if (disposed || !img.isConnected) return false;
    if (inFlightImgs.has(img)) return false;

    const existing = imageRecords.get(img);
    if (existing?.active) return true;

    const realUrl = getRealImageUrl(img);
    if (!realUrl) return false;
    if (!options.isPriority && siteSelectorRules.length > 0 && isInvalidMangaImageSrc(realUrl, siteSelectorRules)) {
      return false;
    }

    // Fast in-page cache hit
    const cachedUrl = existing?.translatedUrl || pageUrlCache.get(realUrl);
    if (cachedUrl) {
      applyTranslatedImage(img, cachedUrl);
      return true;
    }

    const runId = chapterRunId;
    const helper = getHelper();
    const concurrency = ctx.config.manga?.concurrency ?? 10;

    inFlightImgs.add(img);
    activeCount++;
    updateButtonUi();

    let releaseSlot: (() => void) | null = null;
    let unmountSpinner: (() => void) | null = null;

    try {
      // Mount spinner immediately for user-initiated right-click or once slot acquired
      if (options.isPriority) {
        unmountSpinner = createImageSpinner(img);
      }

      if (helper?.acquireMangaSlot) {
        releaseSlot = await helper.acquireMangaSlot(
          options.pageOrder,
          concurrency,
          options.isPriority,
          img,
        );
        if (!releaseSlot || disposed) return false;
        if (!options.isPriority && (!chapterActive || runId !== chapterRunId)) {
          return false;
        }
      }

      if (!unmountSpinner) {
        unmountSpinner = createImageSpinner(img);
      }

      const localDataUrl = tryCaptureDataUrlLocally(img);
      const res = (await chrome.runtime.sendMessage({
        type: "byok_translate_manga_image",
        imageUrl: realUrl,
        imageDataUrl: localDataUrl,
        pageUrl: window.location.href,
        pageOrder: options.pageOrder,
      })) as
        | { ok?: boolean; dataUrl?: string; error?: string; translatedCount?: number }
        | undefined;

      if (disposed) return false;
      if (!options.isPriority && (!chapterActive || runId !== chapterRunId)) {
        return false;
      }

      if (!res?.ok || !res.dataUrl) {
        if (options.isPriority && res?.error) {
          showToast(res.error, true);
        }
        return false;
      }

      if (res.translatedCount && res.translatedCount > 0) {
        pageUrlCache.set(realUrl, res.dataUrl);
        applyTranslatedImage(img, res.dataUrl);
      } else if (options.isPriority) {
        showToast("未在该图片中检测到需要翻译的文字");
      }
      return true;
    } catch (err) {
      if (options.isPriority) {
        showToast(
          err instanceof Error ? err.message : "图片翻译请求失败",
          true,
        );
      }
      return false;
    } finally {
      if (unmountSpinner) {
        try {
          unmountSpinner();
        } catch {
          // ignore
        }
      }
      if (releaseSlot) {
        try {
          releaseSlot();
        } catch {
          // ignore
        }
      }
      inFlightImgs.delete(img);
      activeCount = Math.max(0, activeCount - 1);
      if (!options.isPriority && chapterActive && runId === chapterRunId) {
        doneCount = Math.min(totalCount, doneCount + 1);
      }
      updateButtonUi();
    }
  };

  const stopChapterTranslation = (restoreImages: boolean): void => {
    chapterRunId++;
    chapterActive = false;
    chapterObserver?.disconnect();
    chapterObserver = null;
    getHelper()?.cancelQueuedMangaSlots?.();
    if (restoreImages) {
      for (const img of trackedImages) {
        restoreOriginalImage(img);
      }
    }
    doneCount = 0;
    totalCount = 0;
    updateButtonUi();
  };

  const discoverSiteSpecificImages = (): HTMLImageElement[] => {
    if (!siteSelectorRules.length) return [];
    const seen = new Set<HTMLImageElement>();
    const found: HTMLImageElement[] = [];

    for (const rule of siteSelectorRules) {
      for (const selector of rule.imageSelectors) {
        let nodes: NodeListOf<Element>;
        try {
          nodes = document.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const node of nodes) {
          if (!(node instanceof HTMLImageElement) || seen.has(node)) continue;
          const src = getRealImageUrl(node);
          if (!src || isInvalidMangaImageSrc(src, siteSelectorRules)) continue;
          if (
            node.complete &&
            node.naturalWidth > 0 &&
            (node.naturalWidth < 120 || node.naturalHeight < 120)
          ) {
            continue;
          }
          seen.add(node);
          found.push(node);
        }
      }
      if (found.length > 0) break;
    }

    found.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return found;
  };

  const startChapterTranslation = (): void => {
    const helper = getHelper();
    let images = discoverSiteSpecificImages();
    if (!images.length) {
      const smartImages = helper?.discoverMangaImagesSmart
        ? helper.discoverMangaImagesSmart(document)
        : Array.from(document.querySelectorAll("img")).filter(
            (img) => img.naturalWidth >= 300 && img.naturalHeight >= 300,
          );
      images =
        siteSelectorRules.length > 0
          ? smartImages.filter(
              (img) =>
                !isInvalidMangaImageSrc(getRealImageUrl(img), siteSelectorRules),
            )
          : smartImages;
    }

    if (!images.length) {
      showToast("当前页面未检测到漫画章节图片，可右键单图翻译");
      return;
    }

    chapterRunId++;
    chapterActive = true;
    trackedImages = images;
    totalCount = images.length;
    doneCount = 0;
    updateButtonUi();

    const scope = ctx.config.manga?.preloadScreens || "all";
    if (scope === "all") {
      images.forEach((img, idx) => {
        void translateSingleImage(img, { pageOrder: idx, isPriority: false });
      });
      return;
    }

    const rootMargin =
      helper?.resolvePreloadRootMargin?.(scope) || "4000px 0px 8000px 0px";
    const orderMap = new WeakMap<HTMLImageElement, number>();
    images.forEach((img, idx) => orderMap.set(img, idx));

    chapterObserver?.disconnect();
    chapterObserver = new IntersectionObserver(
      (entries) => {
        if (!chapterActive) return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const img = entry.target as HTMLImageElement;
          chapterObserver?.unobserve(img);
          const idx = orderMap.get(img) ?? 0;
          void translateSingleImage(img, { pageOrder: idx, isPriority: false });
        }
      },
      { rootMargin },
    );

    for (const img of images) {
      chapterObserver.observe(img);
    }
  };

  const mountMangaButton = (): void => {
    if (buttonHost || window !== window.top) return;

    buttonHost = document.createElement("div");
    buttonHost.dataset.byok = "manga-button";
    const side = ctx.config.floatBall.position === "left" ? "left" : "right";
    buttonHost.style.cssText = [
      "position:fixed",
      "top:calc(50% - 48px)",
      side === "left" ? "left:12px" : "right:12px",
      "transform:translateY(-50%)",
      "z-index:2147483647",
    ].join(";");

    const shadow = buttonHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { font-family: system-ui, "PingFang SC", sans-serif; }
        .wrap { position: relative; display: inline-flex; }
        .m-btn {
          width: 38px;
          height: 38px;
          border: 1px solid rgb(255 255 255 / 24%);
          border-radius: 50%;
          padding: 0;
          cursor: pointer;
          display: grid;
          place-items: center;
          color: #f8fbff;
          background: linear-gradient(135deg, #4a85f6 0%, #2554b8 100%);
          box-shadow: 0 4px 14px rgb(24 52 112 / 28%);
          transition: transform 140ms ease, box-shadow 140ms ease, background 140ms ease;
        }
        .m-btn:hover {
          transform: scale(1.06);
          box-shadow: 0 6px 18px rgb(24 52 112 / 36%);
        }
        .m-btn:active { transform: scale(0.96); }
        .m-btn[aria-pressed="true"] {
          background: linear-gradient(135deg, #2554b8 0%, #1a3d8c 100%);
          box-shadow: 0 0 0 2.5px rgb(104 153 236 / 48%), 0 4px 14px rgb(24 52 112 / 35%);
        }
        .m-btn[data-busy="1"] {
          animation: byokPulse 1.5s ease-in-out infinite;
        }
        .m-dot {
          position: absolute;
          top: 1px;
          right: 1px;
          width: 9px;
          height: 9px;
          border-radius: 50%;
          background: #34d399;
          border: 1.5px solid #f8fbff;
          display: none;
        }
        .m-btn[aria-pressed="true"] + .m-dot { display: block; }
        .m-badge {
          position: absolute;
          top: -7px;
          right: -6px;
          padding: 1px 5px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 700;
          line-height: 1.3;
          color: #f8fbff;
          background: #1e3a8a;
          border: 1px solid rgb(255 255 255 / 35%);
          pointer-events: none;
        }
        .m-badge[hidden] { display: none; }
        @keyframes byokPulse {
          0%, 100% { box-shadow: 0 0 0 0 rgb(74 133 246 / 55%), 0 4px 14px rgb(24 52 112 / 30%); }
          50% { box-shadow: 0 0 0 6px rgb(74 133 246 / 0%), 0 4px 14px rgb(24 52 112 / 30%); }
        }
        @media print { :host { display: none !important; } }
      </style>
      <div class="wrap">
        <button class="m-btn" type="button" title="整章漫画翻译 / 还原 (译 BYOK)" aria-label="整章漫画翻译" aria-pressed="false" data-busy="0">
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            <path d="M4.5 18V6h2.8l4.7 7.6L16.7 6h2.8v12h-2.7v-7.5l-3.6 5.9h-2.4L7.2 10.5V18H4.5z" fill="currentColor"/>
          </svg>
        </button>
        <span class="m-dot" aria-hidden="true"></span>
        <span class="m-badge" hidden></span>
      </div>
    `;

    buttonEl = shadow.querySelector<HTMLButtonElement>(".m-btn");
    badgeEl = shadow.querySelector<HTMLSpanElement>(".m-badge");
    buttonEl?.addEventListener("click", () => {
      if (chapterActive) {
        stopChapterTranslation(true);
      } else {
        startChapterTranslation();
      }
    });

    document.documentElement.append(buttonHost);
  };

  // Decide whether to show the blue M floating button on this page
  const siteDecision = matchMangaHost(
    window.location.hostname,
    ctx.config.manga?.customSites || "",
  );

  let autoCheckTimer: number | null = null;
  const checkAutoManga = (): void => {
    if (disposed || buttonHost || siteDecision.excluded) return;
    const helper = getHelper();
    if (helper?.isAutoDetectedMangaPage?.()) {
      mountMangaButton();
    }
  };

  if (window === window.top && !siteDecision.excluded) {
    if (siteDecision.matched) {
      mountMangaButton();
    } else {
      autoCheckTimer = window.setTimeout(checkAutoManga, 1200);
      domObserver = new MutationObserver(() => {
        if (buttonHost) {
          domObserver?.disconnect();
          return;
        }
        if (autoCheckTimer !== null) window.clearTimeout(autoCheckTimer);
        autoCheckTimer = window.setTimeout(checkAutoManga, 700);
      });
      if (document.body) {
        domObserver.observe(document.body, { childList: true, subtree: true });
      }
    }
  }

  // Right-click "翻译图片 / 还原图片" + cache purge listener
  const onRuntimeMessage = (msg: unknown): void => {
    if (!msg || typeof msg !== "object") return;
    const data = msg as { type?: string; srcUrl?: string };

    if (data.type === "byok_context_translate_image") {
      const helper = getHelper();
      const targetImg = helper?.resolveContextImageTarget
        ? helper.resolveContextImageTarget(data.srcUrl)
        : null;
      if (!targetImg) {
        if (window === window.top) {
          showToast("未定位到目标图片，请直接右键点击漫画图片", true);
        }
        return;
      }
      if (restoreOriginalImage(targetImg)) {
        return;
      }
      void translateSingleImage(targetImg, { pageOrder: -1, isPriority: true });
      return;
    }

    if (data.type === "byok_manga_toggle_chapter") {
      if (window === window.top) {
        if (chapterActive) {
          stopChapterTranslation(true);
        } else {
          startChapterTranslation();
        }
      }
      return;
    }

    if (data.type === "byok_manga_cache_purged") {
      pageUrlCache.clear();
    }
  };

  const onFloatBallManga = (e: Event): void => {
    if (window !== window.top) return;
    e.preventDefault();
    if (chapterActive) {
      stopChapterTranslation(true);
    } else {
      startChapterTranslation();
    }
  };

  window.addEventListener("byok:translate-manga", onFloatBallManga);

  try {
    chrome.runtime?.onMessage?.addListener(onRuntimeMessage);
  } catch {
    // ignore in unit tests
  }

  // Alt-hold instant original peek
  const onPointerMove = (e: PointerEvent): void => {
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };

  const restorePeek = (): void => {
    if (!peekingImg) return;
    const rec = imageRecords.get(peekingImg);
    if (rec && rec.active && rec.translatedUrl) {
      peekingImg.src = rec.translatedUrl;
    }
    peekingImg = null;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Alt" || e.repeat || e.ctrlKey || e.metaKey || e.shiftKey) {
      return;
    }
    const stack = document.elementsFromPoint?.(lastPointerX, lastPointerY) ?? [];
    for (const el of stack) {
      if (el instanceof HTMLImageElement) {
        const rec = imageRecords.get(el);
        if (rec?.active && rec.origSrc) {
          peekingImg = el;
          el.src = rec.origSrc;
          break;
        }
      }
    }
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === "Alt") restorePeek();
  };

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", restorePeek);

  return () => {
    disposed = true;
    restorePeek();
    stopChapterTranslation(false);
    if (autoCheckTimer !== null) window.clearTimeout(autoCheckTimer);
    domObserver?.disconnect();
    buttonHost?.remove();
    buttonHost = null;
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch {
      // ignore
    }
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", restorePeek);
    window.removeEventListener("byok:translate-manga", onFloatBallManga);
  };
}
