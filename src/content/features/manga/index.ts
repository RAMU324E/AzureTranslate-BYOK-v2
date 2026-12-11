/**
 * Clean-room BYOK Manga & Image Visual Translation Content Feature.
 * - Unified frosted terracotta edge-dock slot (with matching standalone fallback) on manga chapters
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
import { setUiLocaleOverride, t } from "../../../ui/shared/i18n";
import type { FeatureContext } from "../context";
import {
  FLOAT_DOCK_READY_EVENT,
  type EdgeDockBridge,
  type EdgeDockMangaSlotHandle,
  type EdgeDockMangaSlotState,
} from "../float-ball";

interface MangaPageHelperApi {
  LAZY_SRC_ATTRS?: readonly string[];
  isBadMangaAncestor?(el: Element | null): boolean;
  isMultiColCoverGrid?(
    input: HTMLImageElement | readonly HTMLImageElement[],
  ): boolean;
  discoverMangaImagesSmart(
    imgRule?: { inValidSrcRegex?: string[] } | null,
    opts?: { strictChapter?: boolean },
    invalidRegexFn?: ((url: string) => boolean) | null,
  ): HTMLImageElement[];
  isAutoDetectedMangaPage(
    imgRule?: { inValidSrcRegex?: string[] } | null,
    invalidRegexFn?: ((url: string) => boolean) | null,
  ): boolean;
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
  realOrigSrc: string;
  origSrcset: string;
  lazyAttrs: Array<[string, string]>;
  pairedBgEl: HTMLElement | null;
  origBgImage: string;
  translatedUrl: string;
  cacheGen: number;
  active: boolean;
}

const DEFAULT_LAZY_SRC_ATTRS = [
  "data-original",
  "data-src",
  "data-lazy-src",
  "data-echo",
  "data-url",
  "data-img",
  "data-image",
  "data-actualsrc",
  "data-cfsrc",
] as const;

const imageRecords = new WeakMap<HTMLImageElement, ImageRecord>();
const pageUrlCache = new Map<string, string>();
const inFlightImgs = new WeakSet<HTMLImageElement>();
let cacheGeneration = 0;

function getHelper(): MangaPageHelperApi | undefined {
  return (
    globalThis as unknown as { BYOKMangaPageHelper?: MangaPageHelperApi }
  ).BYOKMangaPageHelper;
}

export function resolveRuntimeMangaConcurrency(configured: number): number {
  const base = Math.max(1, Math.round(configured || 10));
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return base;
  }
  const ua = navigator.userAgent || "";
  const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const shortSide = Math.min(
    window.screen?.width || window.innerWidth || 1024,
    window.screen?.height || window.innerHeight || 1024,
  );
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (isMobileUa || isCoarse) {
    // Cap concurrent WASM/Canvas/VLM jobs on phones (3) and tablets (5) to avoid mobile OOM kills
    const cap = shortSide <= 600 ? 3 : 5;
    return Math.min(base, cap);
  }
  return base;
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
    "max-width:min(420px,calc(100vw - 24px))",
    "padding:9px 16px",
    "border-radius:10px",
    "font:500 13px/1.45 system-ui,'PingFang SC',sans-serif",
    "color:#faf6f0",
    isError
      ? "background:rgba(165,52,40,0.94);border:1px solid rgba(255,224,214,0.22)"
      : "background:rgba(28,24,22,0.92);border:1px solid rgba(220,200,185,0.16)",
    "backdrop-filter:blur(8px)",
    "-webkit-backdrop-filter:blur(8px)",
    "box-shadow:0 8px 24px rgba(18,12,10,0.30)",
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
    "background:rgba(28,24,22,0.88)",
    "border:1px solid rgba(220,200,185,0.16)",
    "color:#f4ede4",
    "font:500 12px/1.2 system-ui,'PingFang SC',sans-serif",
    "box-shadow:0 8px 24px rgba(14,10,8,0.36)",
    "backdrop-filter:blur(6px)",
    "-webkit-backdrop-filter:blur(6px)",
    "pointer-events:none",
    "z-index:2147483645",
  ].join(";");
  spinner.innerHTML =
    '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#d4846a" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.85s" repeatCount="indefinite"/></path></svg><span></span>';
  const labelSpan = spinner.querySelector("span");
  if (labelSpan) labelSpan.textContent = t("mangaPage.detecting");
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

/**
 * Detect twin CSS background-image display layers paired with visually hidden <img> tags
 * (e.g. X.com / react-native-web `<Image>` renders a sibling `<div style="background-image:url(...)">`
 * over an `<img style="opacity:0;z-index:-1">`).
 */
function findPairedBgDisplayEl(
  img: HTMLImageElement,
  origUrl?: string,
): HTMLElement | null {
  try {
    const cs = window.getComputedStyle(img);
    const imgHiddenByStyle =
      Number.parseFloat(cs.opacity || "1") < 0.05 || cs.zIndex === "-1";
    const candidates: Array<Element | null | undefined> = [
      img.previousElementSibling,
      img.nextElementSibling,
      img.parentElement,
    ];
    const normOrig = (origUrl || img.currentSrc || img.src || "").split("?")[0];
    for (const cand of candidates) {
      if (!(cand instanceof HTMLElement)) continue;
      const bg = window.getComputedStyle(cand).backgroundImage || cand.style.backgroundImage || "";
      if (!bg || bg === "none" || !bg.includes("url(")) continue;
      if (imgHiddenByStyle || (normOrig && bg.includes(normOrig))) {
        return cand;
      }
    }
  } catch {
    // ignore style errors in headless/jsdom environments
  }
  return null;
}

function applyTranslatedImage(
  img: HTMLImageElement,
  translatedUrl: string,
  realOrigUrl?: string,
  currentCacheGen = cacheGeneration,
): void {
  const existing = imageRecords.get(img);
  const origSrc = existing?.origSrc ?? img.getAttribute("src") ?? img.src ?? "";
  const realOrigSrc = existing?.realOrigSrc || realOrigUrl || origSrc;
  const origSrcset = existing?.origSrcset ?? img.getAttribute("srcset") ?? "";
  const lazyAttrNames = getHelper()?.LAZY_SRC_ATTRS ?? DEFAULT_LAZY_SRC_ATTRS;
  const lazyAttrs: Array<[string, string]> = existing?.lazyAttrs
    ? [...existing.lazyAttrs]
    : [];
  for (const attr of lazyAttrNames) {
    const val = img.getAttribute(attr);
    if (val !== null) {
      if (!lazyAttrs.some(([k]) => k === attr)) {
        lazyAttrs.push([attr, val]);
      }
      img.removeAttribute(attr);
    }
  }
  const pairedBgEl =
    existing?.pairedBgEl?.isConnected
      ? existing.pairedBgEl
      : findPairedBgDisplayEl(img, realOrigSrc);
  const origBgImage =
    existing?.pairedBgEl === pairedBgEl && existing?.origBgImage
      ? existing.origBgImage
      : pairedBgEl
        ? pairedBgEl.style.backgroundImage ||
          window.getComputedStyle(pairedBgEl).backgroundImage ||
          ""
        : "";
  imageRecords.set(img, {
    origSrc,
    realOrigSrc,
    origSrcset,
    lazyAttrs,
    pairedBgEl,
    origBgImage,
    translatedUrl,
    cacheGen: currentCacheGen,
    active: true,
  });
  img.dataset.byokTranslated = "1";
  if (origSrcset) img.removeAttribute("srcset");
  img.src = translatedUrl;
  if (pairedBgEl) {
    pairedBgEl.style.backgroundImage = `url("${translatedUrl}")`;
  }
}

function restoreOriginalImage(img: HTMLImageElement): boolean {
  const rec = imageRecords.get(img);
  if (!rec || !rec.active) return false;
  rec.active = false;
  delete img.dataset.byokTranslated;
  if (rec.origSrcset) {
    img.setAttribute("srcset", rec.origSrcset);
  }
  for (const [attr, val] of rec.lazyAttrs) {
    img.setAttribute(attr, val);
  }
  img.src = rec.realOrigSrc || rec.origSrc;
  if (rec.pairedBgEl?.isConnected) {
    rec.pairedBgEl.style.backgroundImage = rec.origBgImage;
  }
  return true;
}

export function initManga(ctx: FeatureContext): () => void {
  setUiLocaleOverride(ctx.config.uiLanguage);
  if (!ctx.config.manga?.enabled) return () => undefined;

  let disposed = false;
  let chapterActive = false;
  let chapterRunId = 0;
  let activeCount = 0;
  let doneCount = 0;
  let totalCount = 0;
  let chapterObserver: IntersectionObserver | null = null;
  let chapterDomObserver: MutationObserver | null = null;
  let chapterRescanTimer: number | null = null;
  let domObserver: MutationObserver | null = null;
  let trackedImages: HTMLImageElement[] = [];
  let trackedSet = new WeakSet<HTMLImageElement>();
  let chapterOrderMap = new WeakMap<HTMLImageElement, number>();
  let buttonMounted = false;
  let dockedSlot: EdgeDockMangaSlotHandle | null = null;
  let buttonHost: HTMLDivElement | null = null;
  let standaloneDockEl: HTMLElement | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let badgeEl: HTMLSpanElement | null = null;

  // Alt-hold original peek state
  let lastPointerX = 0;
  let lastPointerY = 0;
  let peekingImg: HTMLImageElement | null = null;
  const siteSelectorRules = getMangaSiteSelectorRules(window.location.hostname);

  const getSlotState = (): EdgeDockMangaSlotState => ({
    active: chapterActive,
    busy: activeCount > 0,
    badge:
      activeCount > 0 && totalCount > 0
        ? `${doneCount}/${totalCount}`
        : undefined,
  });

  const updateButtonUi = (): void => {
    const state = getSlotState();
    if (dockedSlot) {
      dockedSlot.setState(state);
      return;
    }
    if (!buttonEl || !badgeEl) return;
    buttonEl.setAttribute("aria-pressed", String(state.active));
    buttonEl.dataset.busy = state.busy ? "1" : "0";
    if (standaloneDockEl) {
      standaloneDockEl.dataset.active =
        state.active || state.busy ? "true" : "false";
    }
    if (state.badge) {
      badgeEl.textContent = state.badge;
      badgeEl.hidden = false;
    } else {
      badgeEl.textContent = "";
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

    // Fast in-page cache hit (invalidated when cacheGeneration bumps)
    const validExistingUrl =
      existing && existing.cacheGen === cacheGeneration
        ? existing.translatedUrl
        : "";
    const cachedUrl = validExistingUrl || pageUrlCache.get(realUrl);
    if (cachedUrl) {
      applyTranslatedImage(img, cachedUrl, realUrl, cacheGeneration);
      return true;
    }

    const runId = chapterRunId;
    const reqGen = cacheGeneration;
    const helper = getHelper();
    const concurrency = resolveRuntimeMangaConcurrency(
      ctx.config.manga?.concurrency ?? 10,
    );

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
        if (reqGen === cacheGeneration) {
          pageUrlCache.set(realUrl, res.dataUrl);
        }
        applyTranslatedImage(img, res.dataUrl, realUrl, reqGen);
      } else if (options.isPriority) {
        showToast(t("mangaPage.noTextFound"));
      }
      return true;
    } catch (err) {
      if (options.isPriority) {
        showToast(
          err instanceof Error ? err.message : t("mangaPage.requestFailed"),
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
    chapterDomObserver?.disconnect();
    chapterDomObserver = null;
    if (chapterRescanTimer !== null) {
      window.clearTimeout(chapterRescanTimer);
      chapterRescanTimer = null;
    }
    getHelper()?.cancelQueuedMangaSlots?.();
    if (restoreImages) {
      for (const img of trackedImages) {
        restoreOriginalImage(img);
      }
    }
    trackedSet = new WeakSet<HTMLImageElement>();
    chapterOrderMap = new WeakMap<HTMLImageElement, number>();
    doneCount = 0;
    totalCount = 0;
    updateButtonUi();
  };

  const discoverSiteSpecificImages = (): {
    images: HTMLImageElement[];
    skippedCoverGrid: boolean;
  } => {
    if (!siteSelectorRules.length) {
      return { images: [], skippedCoverGrid: false };
    }
    const helper = getHelper();
    const seen = new Set<HTMLImageElement>();
    const found: HTMLImageElement[] = [];
    let skippedCoverGrid = false;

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
          if (helper?.isBadMangaAncestor?.(node)) continue;
          if (helper?.isMultiColCoverGrid?.(node)) {
            skippedCoverGrid = true;
            continue;
          }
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

    if (found.length > 0 && helper?.isMultiColCoverGrid?.(found)) {
      return { images: [], skippedCoverGrid: true };
    }

    found.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return { images: found, skippedCoverGrid };
  };

  const discoverChapterImages = (): {
    images: HTMLImageElement[];
    skippedCoverGrid: boolean;
  } => {
    const helper = getHelper();
    const siteDiscovery = discoverSiteSpecificImages();
    let images = siteDiscovery.images;
    let skippedCoverGrid = siteDiscovery.skippedCoverGrid;

    if (!images.length) {
      const smartImages = helper?.discoverMangaImagesSmart
        ? helper.discoverMangaImagesSmart(
            null,
            {},
            siteSelectorRules.length > 0
              ? (url) => isInvalidMangaImageSrc(url, siteSelectorRules)
              : null,
          )
        : Array.from(document.querySelectorAll("img")).filter(
            (img) => img.naturalWidth >= 300 && img.naturalHeight >= 300,
          );
      images = smartImages.filter((img) => {
        if (helper?.isBadMangaAncestor?.(img)) return false;
        if (helper?.isMultiColCoverGrid?.(img)) {
          skippedCoverGrid = true;
          return false;
        }
        if (
          siteSelectorRules.length > 0 &&
          isInvalidMangaImageSrc(getRealImageUrl(img), siteSelectorRules)
        ) {
          return false;
        }
        return true;
      });
    }

    if (images.length > 0 && helper?.isMultiColCoverGrid?.(images)) {
      images = [];
      skippedCoverGrid = true;
    }

    return { images, skippedCoverGrid };
  };

  const enqueueChapterImages = (
    newImages: HTMLImageElement[],
    scope: string,
  ): void => {
    for (const img of newImages) {
      if (trackedSet.has(img)) continue;
      trackedSet.add(img);
      const idx = trackedImages.length;
      trackedImages.push(img);
      chapterOrderMap.set(img, idx);
      totalCount = trackedImages.length;
      if (scope === "all") {
        void translateSingleImage(img, { pageOrder: idx, isPriority: false });
      } else {
        chapterObserver?.observe(img);
      }
    }
    updateButtonUi();
  };

  const startChapterTranslation = (): void => {
    const helper = getHelper();
    const { images, skippedCoverGrid } = discoverChapterImages();

    if (!images.length) {
      showToast(
        siteDecision.matched || skippedCoverGrid
          ? t("mangaPage.noChapterSkippedCovers")
          : t("mangaPage.noChapterFound"),
      );
      return;
    }

    // Ensure the M button & progress badge are visible even on manually triggered non-whitelisted sites
    if (!buttonMounted) {
      mountMangaButton();
    }

    chapterRunId++;
    chapterActive = true;
    trackedImages = [];
    trackedSet = new WeakSet<HTMLImageElement>();
    chapterOrderMap = new WeakMap<HTMLImageElement, number>();
    totalCount = 0;
    doneCount = 0;

    const scope = ctx.config.manga?.preloadScreens || "all";

    chapterObserver?.disconnect();
    chapterObserver = null;
    if (scope !== "all") {
      const rootMargin =
        helper?.resolvePreloadRootMargin?.(scope) || "4000px 0px 8000px 0px";
      chapterObserver = new IntersectionObserver(
        (entries) => {
          if (!chapterActive) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const img = entry.target as HTMLImageElement;
            chapterObserver?.unobserve(img);
            const idx = chapterOrderMap.get(img) ?? 0;
            void translateSingleImage(img, { pageOrder: idx, isPriority: false });
          }
        },
        { rootMargin },
      );
    }

    enqueueChapterImages(images, scope);

    // Watch for dynamically mounted / lazy-populated chapter pages (e.g. virtualized React/Next.js readers)
    chapterDomObserver?.disconnect();
    if (document.body) {
      const activeRunId = chapterRunId;
      chapterDomObserver = new MutationObserver(() => {
        if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
        if (chapterRescanTimer !== null) return;
        chapterRescanTimer = window.setTimeout(() => {
          chapterRescanTimer = null;
          if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
          const { images: latest } = discoverChapterImages();
          const fresh = latest.filter((img) => !trackedSet.has(img));
          if (fresh.length > 0) {
            enqueueChapterImages(fresh, scope);
          }
        }, 350);
      });
      chapterDomObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "data-src", "data-original", "srcset"],
      });
    }
  };

  const toggleChapterTranslation = (): void => {
    if (chapterActive) {
      stopChapterTranslation(true);
    } else {
      startChapterTranslation();
    }
  };

  const unmountStandaloneButton = (): void => {
    buttonHost?.remove();
    buttonHost = null;
    standaloneDockEl = null;
    buttonEl = null;
    badgeEl = null;
  };

  const attachToEdgeDock = (dock: EdgeDockBridge): boolean => {
    if (disposed || dockedSlot) return false;
    unmountStandaloneButton();
    dockedSlot = dock.mountMangaSlot({
      onClick: toggleChapterTranslation,
      initialState: getSlotState(),
    });
    buttonEl = dockedSlot.button;
    buttonMounted = true;
    updateButtonUi();
    return true;
  };

  const mountMangaButton = (): void => {
    if (buttonMounted || window !== window.top) return;

    const existingDock = (
      window as Window & { __byokEdgeDock?: EdgeDockBridge }
    ).__byokEdgeDock;
    if (existingDock && attachToEdgeDock(existingDock)) {
      return;
    }

    buttonHost = document.createElement("div");
    buttonHost.dataset.byok = "manga-button";
    const side = ctx.config.floatBall.position === "left" ? "left" : "right";
    buttonHost.dataset.side = side;
    buttonHost.dataset.theme = ctx.config.uiTheme ?? "system";
    buttonHost.style.cssText = [
      "position:fixed",
      "top:50%",
      side === "left" ? "left:0" : "right:0",
      "transform:translateY(-50%)",
      "z-index:2147483647",
    ].join(";");

    const shadow = buttonHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host {
          color-scheme: light dark;
          font-family: system-ui, -apple-system, "PingFang SC", "Segoe UI", sans-serif;
          --md-dock-bg: rgba(253, 250, 245, 0.92);
          --md-dock-border: rgba(140, 120, 102, 0.24);
          --md-text: #26211e;
          --md-hover: rgba(181, 73, 53, 0.08);
          --md-accent: #b54935;
          --md-active-bg: rgba(181, 73, 53, 0.12);
          --md-accent-ring: rgba(181, 73, 53, 0.34);
          --md-badge-bg: #b54935;
          --md-badge-text: #faf6f0;
          --md-shadow: 0 8px 22px rgba(38, 28, 20, 0.12), 0 1px 3px rgba(38, 28, 20, 0.08);
        }
        :host([data-theme="dark"]) {
          --md-dock-bg: rgba(28, 25, 23, 0.90);
          --md-dock-border: rgba(220, 200, 185, 0.14);
          --md-text: #ece6df;
          --md-hover: rgba(212, 132, 106, 0.12);
          --md-accent: #d4846a;
          --md-active-bg: rgba(212, 132, 106, 0.16);
          --md-accent-ring: rgba(212, 132, 106, 0.36);
          --md-badge-bg: #d4846a;
          --md-badge-text: #1c1917;
          --md-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.28);
        }
        @media (prefers-color-scheme: dark) {
          :host(:not([data-theme="light"])) {
            --md-dock-bg: rgba(28, 25, 23, 0.90);
            --md-dock-border: rgba(220, 200, 185, 0.14);
            --md-text: #ece6df;
            --md-hover: rgba(212, 132, 106, 0.12);
            --md-accent: #d4846a;
            --md-active-bg: rgba(212, 132, 106, 0.16);
            --md-accent-ring: rgba(212, 132, 106, 0.36);
            --md-badge-bg: #d4846a;
            --md-badge-text: #1c1917;
            --md-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.28);
          }
        }
        .wrap { position: relative; display: inline-flex; align-items: center; }
        .dock {
          position: relative;
          width: 35px;
          padding: 4px 3px 4px 4px;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          align-items: center;
          border-radius: 10px 0 0 10px;
          border: 1px solid var(--md-dock-border);
          border-right: 0;
          background: var(--md-dock-bg);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          box-shadow: var(--md-shadow);
          opacity: 0.9;
          transition:
            opacity 160ms ease,
            box-shadow 160ms ease;
        }
        :host([data-side="left"]) .dock {
          padding: 4px 4px 4px 3px;
          border-radius: 0 10px 10px 0;
          border-right: 1px solid var(--md-dock-border);
          border-left: 0;
        }
        .wrap:hover .dock,
        .wrap:focus-within .dock,
        .dock[data-active="true"] {
          opacity: 1;
        }
        .slot { position: relative; display: grid; place-items: center; }
        .m-btn {
          width: 28px;
          height: 28px;
          border: 0;
          border-radius: 8px;
          padding: 0;
          cursor: pointer;
          touch-action: manipulation;
          display: grid;
          place-items: center;
          color: var(--md-text);
          background: transparent;
          transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease, transform 120ms ease;
        }
        @media (pointer: coarse) {
          .dock {
            width: 40px;
            padding: 5px 4px;
          }
          .m-btn {
            width: 32px;
            height: 32px;
          }
        }
        .m-btn:hover,
        .m-btn:focus-visible {
          background: var(--md-hover);
          color: var(--md-accent);
          outline: none;
        }
        .m-btn:active { transform: scale(0.94); }
        .m-btn[aria-pressed="true"] {
          background: var(--md-active-bg);
          color: var(--md-accent);
        }
        .m-btn[data-busy="1"] {
          box-shadow: 0 0 0 1.5px var(--md-accent-ring);
          animation: byokTerracottaPulse 1.3s ease-in-out infinite;
        }
        .m-label {
          font-size: 13px;
          font-weight: 700;
          line-height: 1;
          letter-spacing: -0.02em;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
          pointer-events: none;
        }
        .m-dot {
          position: absolute;
          top: 2px;
          right: 2px;
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: var(--md-accent);
          display: none;
          pointer-events: none;
        }
        .m-btn[aria-pressed="true"] + .m-dot { display: block; }
        .m-badge {
          position: absolute;
          top: 50%;
          right: 34px;
          transform: translateY(-50%);
          padding: 1px 6px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 600;
          line-height: 1.35;
          color: var(--md-badge-text);
          background: var(--md-badge-bg);
          box-shadow: 0 2px 8px rgba(38, 28, 20, 0.22);
          white-space: nowrap;
          pointer-events: none;
        }
        :host([data-side="left"]) .m-badge {
          left: 34px;
          right: auto;
        }
        .m-badge[hidden] { display: none; }
        @keyframes byokTerracottaPulse {
          0%, 100% { box-shadow: 0 0 0 1px var(--md-accent-ring); }
          50% { box-shadow: 0 0 0 3.5px transparent; }
        }
        @media print { :host { display: none !important; } }
      </style>
      <div class="wrap">
        <div class="dock" data-active="false">
          <div class="slot">
            <button class="m-btn" type="button" title="${t("floatBall.mangaTitle")}" aria-label="${t("floatBall.mangaAria")}" aria-pressed="false" data-busy="0">
              <span class="m-label" aria-hidden="true">M</span>
            </button>
            <span class="m-dot" aria-hidden="true"></span>
            <span class="m-badge" hidden></span>
          </div>
        </div>
      </div>
    `;

    standaloneDockEl = shadow.querySelector<HTMLElement>(".dock");
    buttonEl = shadow.querySelector<HTMLButtonElement>(".m-btn");
    badgeEl = shadow.querySelector<HTMLSpanElement>(".m-badge");
    buttonEl?.addEventListener("click", toggleChapterTranslation);

    document.documentElement.append(buttonHost);
    buttonMounted = true;
    updateButtonUi();
  };

  // Decide whether to show the manga translation control on this page
  const siteDecision = matchMangaHost(
    window.location.hostname,
    ctx.config.manga?.customSites || "",
  );

  let autoCheckTimer: number | null = null;
  const checkAutoManga = (): void => {
    if (disposed || buttonMounted || siteDecision.excluded) return;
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
        if (buttonMounted) {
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

  const onFloatDockReady = (event: Event): void => {
    if (disposed || window !== window.top || !buttonMounted || dockedSlot) {
      return;
    }
    const detail = (event as CustomEvent<EdgeDockBridge | undefined>).detail;
    const dock =
      detail ??
      (window as Window & { __byokEdgeDock?: EdgeDockBridge }).__byokEdgeDock;
    if (dock) {
      attachToEdgeDock(dock);
    }
  };
  window.addEventListener(FLOAT_DOCK_READY_EVENT, onFloatDockReady);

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
          showToast(t("mangaPage.targetNotFound"), true);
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
      cacheGeneration++;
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
      if (rec.pairedBgEl?.isConnected) {
        rec.pairedBgEl.style.backgroundImage = `url("${rec.translatedUrl}")`;
      }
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
        const peekSrc = rec?.realOrigSrc || rec?.origSrc;
        if (rec?.active && peekSrc) {
          peekingImg = el;
          el.src = peekSrc;
          if (rec.pairedBgEl?.isConnected) {
            rec.pairedBgEl.style.backgroundImage = rec.origBgImage;
          }
          break;
        }
      }
    }
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === "Alt") restorePeek();
  };

  // Touch double-tap on translated manga images toggles original / translated view (mobile Alt-peek equivalent)
  let lastTouchTap: { time: number; x: number; y: number; img: HTMLImageElement } | null = null;
  let touchStartPos: { id: number; x: number; y: number } | null = null;

  const findTranslatedMangaImgAt = (x: number, y: number): HTMLImageElement | null => {
    const stack = document.elementsFromPoint?.(x, y) ?? [];
    for (const el of stack) {
      if (el instanceof HTMLImageElement && imageRecords.has(el)) {
        return el;
      }
    }
    return null;
  };

  const onTouchPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    touchStartPos = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  const onTouchPointerUp = (e: PointerEvent): void => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    const start = touchStartPos;
    touchStartPos = null;
    if (!start || start.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 16) return;

    const img = findTranslatedMangaImgAt(e.clientX, e.clientY);
    if (!img) {
      lastTouchTap = null;
      return;
    }
    const now = Date.now();
    if (
      lastTouchTap &&
      lastTouchTap.img === img &&
      now - lastTouchTap.time <= 320 &&
      Math.hypot(e.clientX - lastTouchTap.x, e.clientY - lastTouchTap.y) <= 28
    ) {
      lastTouchTap = null;
      const rec = imageRecords.get(img);
      if (!rec) return;
      if (rec.active) {
        restoreOriginalImage(img);
      } else if (rec.translatedUrl) {
        applyTranslatedImage(img, rec.translatedUrl, rec.realOrigSrc, rec.cacheGen);
      }
      return;
    }
    lastTouchTap = { time: now, x: e.clientX, y: e.clientY, img };
  };

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onTouchPointerDown, { passive: true });
  document.addEventListener("pointerup", onTouchPointerUp, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", restorePeek);

  return () => {
    disposed = true;
    restorePeek();
    stopChapterTranslation(false);
    if (autoCheckTimer !== null) window.clearTimeout(autoCheckTimer);
    domObserver?.disconnect();
    dockedSlot?.unmount();
    dockedSlot = null;
    unmountStandaloneButton();
    buttonMounted = false;
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch {
      // ignore
    }
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onTouchPointerDown);
    document.removeEventListener("pointerup", onTouchPointerUp);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", restorePeek);
    window.removeEventListener("byok:translate-manga", onFloatBallManga);
    window.removeEventListener(FLOAT_DOCK_READY_EVENT, onFloatDockReady);
  };
}
