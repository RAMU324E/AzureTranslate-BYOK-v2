import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import type { FeatureContext } from "../context";
import { getMangaSiteSelectorRules } from "../../../shared/manga-sites";
import { initManga } from "./index";

function createMangaContext(): FeatureContext {
  return {
    config: {
      floatBall: { enabled: true, position: "right" },
      uiTheme: "light",
      manga: {
        enabled: true,
        visionService: "openai-compatible",
        direction: "vertical",
        fontFamily: "default",
        customFont: "",
        fontScale: 1,
        preloadScreens: "all",
        concurrency: 4,
        glossary: "",
        customSites: window.location.hostname || "localhost",
        debugFileLog: false,
      },
    } as unknown as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(),
    isTranslated: vi.fn(() => false),
  };
}

function mockRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement
    .querySelectorAll("[data-byok]")
    .forEach((el) => el.remove());
  vi.restoreAllMocks();
});

describe("manga pipeline P0/P1 fixes", () => {
  it("excludes overly broad homepage selectors from rawkuma catch-all rules", () => {
    const rules = getMangaSiteSelectorRules("rawkuma.net");
    const allSelectors = rules.flatMap((r) => r.imageSelectors);
    expect(allSelectors).toContain("#readerarea img");
    expect(allSelectors).not.toContain("#content img");
    expect(allSelectors).not.toContain("#root img");
    expect(allSelectors).not.toContain(".main-container img");
    expect(allSelectors).not.toContain("center img");
    expect(allSelectors).not.toContain(".render img");
    expect(allSelectors).not.toContain("img.comic-thumb");
  });

  it("skips multi-column homepage cover grids and renders M label on standalone fallback button", () => {
    const grid = document.createElement("div");
    grid.className = "cover-grid";
    for (let i = 0; i < 4; i++) {
      const img = document.createElement("img");
      img.src = `https://cdn.example.com/cover-${i}.jpg`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 400 });
      Object.defineProperty(img, "naturalHeight", { value: 560 });
      mockRect(img, { left: 20 + i * 220, top: 100, width: 200, height: 280 });
      grid.append(img);
    }
    document.body.append(grid);

    const dispose = initManga(createMangaContext());
    const host = document.querySelector<HTMLElement>('[data-byok="manga-button"]')!;
    const btn = host.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!;
    expect(btn.querySelector(".m-label")?.textContent).toBe("M");
    expect(btn.querySelector("svg")).toBeNull();

    btn.click();

    const toast = document.querySelector<HTMLElement>('[data-byok="manga-toast"]');
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toContain("已自动跳过封面列表");
    dispose();
  });

  it("strips lazy-src attributes during translation, restores realOrigSrc, and invalidates WeakMap cache on purge", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    let callCount = 0;
    const sendMessage = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,TRANSLATED_${callCount}_PAYLOAD`,
        translatedCount: 2,
      };
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const img = document.createElement("img");
    img.setAttribute("src", "https://cdn.example.com/loading.gif");
    img.setAttribute("data-src", "https://cdn.example.com/chapter/page-1.jpg");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 40, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    expect(runtimeListener).toBeTypeOf("function");

    // 1. Right-click translate image via contextmenu + runtime message
    img.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
    );
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: "https://cdn.example.com/chapter/page-1.jpg",
    });
    await vi.waitFor(() => {
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(callCount).toBe(1);
    expect(img.getAttribute("data-src")).toBeNull();
    expect(img.src).toContain("TRANSLATED_1_PAYLOAD");

    // 2. Right-click again to restore original (must restore realOrigSrc, not loading.gif)
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: img.src,
    });
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(img.src).toBe("https://cdn.example.com/chapter/page-1.jpg");
    expect(img.getAttribute("data-src")).toBe(
      "https://cdn.example.com/chapter/page-1.jpg",
    );

    // 3. Purge cache -> bumps cacheGeneration and invalidates WeakMap translatedUrl
    runtimeListener!({ type: "byok_manga_cache_purged", maxAgeMs: 0 });

    // 4. Translating again must hit background (not stale WeakMap cache)
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: "https://cdn.example.com/chapter/page-1.jpg",
    });
    await vi.waitFor(() => {
      expect(callCount).toBe(2);
    });
    expect(img.src).toContain("TRANSLATED_2_PAYLOAD");

    dispose();
  });

  it("updates and restores paired CSS background-image display layers (e.g. X.com react-native-web)", async () => {
    const origUrl = "https://pbs.twimg.com/media/HZOwMDbbIAAhZxB?format=jpg&name=4096x4096";
    const translatedDataUrl = "data:image/webp;base64,X_TRANSLATED_PAYLOAD";
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const sendMessage = vi.fn(async () => ({
      ok: true,
      dataUrl: translatedDataUrl,
      translatedCount: 4,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const wrapper = document.createElement("div");
    const bgDiv = document.createElement("div");
    bgDiv.style.backgroundImage = `url("${origUrl}")`;
    const img = document.createElement("img");
    img.src = origUrl;
    img.style.opacity = "0";
    img.style.zIndex = "-1";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 1920 });
    Object.defineProperty(img, "naturalHeight", { value: 1080 });
    mockRect(img, { left: 100, top: 40, width: 872, height: 491 });
    wrapper.append(bgDiv, img);
    document.body.append(wrapper);

    const dispose = initManga(createMangaContext());
    expect(runtimeListener).toBeTypeOf("function");

    img.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
    );
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: origUrl,
    });
    await vi.waitFor(() => {
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(bgDiv.style.backgroundImage).toContain("X_TRANSLATED_PAYLOAD");

    // Second right-click restores both img.src and paired background-image
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: translatedDataUrl,
    });
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(img.src).toBe(origUrl);
    expect(bgDiv.style.backgroundImage).toContain("pbs.twimg.com/media/HZOwMDbbIAAhZxB");

    dispose();
  });

  it("auto-detects single-image wrapper chapters (e.g. webtoonclub.com), mounts M button on manual start, and translates dynamically appended pages", async () => {
    const calledUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl) calledUrls.push(msg.imageUrl);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,PAGE_${calledUrls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const chapterContainer = document.createElement("div");
    chapterContainer.className = "mx-auto max-w-4xl";
    const addPage = (num: number) => {
      const slot = document.createElement("div");
      slot.className = "relative";
      const img = document.createElement("img");
      img.src = `https://webtoon-example.test/uploads/00${num}.webp`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1500 });
      mockRect(img, { left: 100, top: (num - 1) * 1500, width: 800, height: 1500 });
      slot.append(img);
      chapterContainer.append(slot);
      return img;
    };

    for (let i = 1; i <= 4; i++) addPage(i);
    document.body.append(chapterContainer);

    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper?: { isAutoDetectedMangaPage?: () => boolean };
      }
    ).BYOKMangaPageHelper;
    expect(helper?.isAutoDetectedMangaPage?.()).toBe(true);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(calledUrls).toHaveLength(4);
    });

    // M button should be mounted on manual start even on non-whitelisted host
    const standalone = document.querySelector('[data-byok="manga-button"]');
    expect(standalone?.shadowRoot?.querySelector(".m-btn")?.textContent?.trim()).toBe("M");

    // Dynamically mount page 5 (simulating virtualized scroll reader)
    addPage(5);
    await vi.waitFor(
      () => {
        expect(calledUrls).toContain("https://webtoon-example.test/uploads/005.webp");
      },
      { timeout: 2000 },
    );

    dispose();
  });
});
