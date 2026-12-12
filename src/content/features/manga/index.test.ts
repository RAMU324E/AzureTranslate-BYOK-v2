import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import type { FeatureContext } from "../context";
import { getMangaSiteSelectorRules } from "../../../shared/manga-sites";
import { initManga, tryCaptureDataUrlLocally } from "./index";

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
  window.sessionStorage.clear();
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

  it("auto-translates when a single-page SPA reader swaps img.src in place without interfering with original peek", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -1 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,SPA_PAGE_${calls.length}`,
          translatedCount: 3,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://eh-example.test/pages/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(calls[0]).toEqual({
      url: "https://eh-example.test/pages/page-1.jpg",
      order: 0,
    });

    // Reverting to origSrc (as in Alt-peek or restore) must NOT trigger spurious re-translation
    img.src = "https://eh-example.test/pages/page-1.jpg";
    await new Promise((r) => setTimeout(r, 450));
    expect(calls).toHaveLength(1);

    // Site swaps the SAME <img> element to page 2 -> must auto-translate with incremented pageOrder
    img.src = "https://eh-example.test/pages/page-2.jpg";
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
        expect(img.src).toContain("SPA_PAGE_2");
      },
      { timeout: 2000 },
    );
    expect(calls[1]).toEqual({
      url: "https://eh-example.test/pages/page-2.jpg",
      order: 1,
    });

    dispose();
  });

  it("auto-follows across full-page reloads via per-tab sessionStorage until user turns M off", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -1 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,RELOAD_PAGE_${calls.length}`,
          translatedCount: 2,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const mountSinglePageImg = (url: string) => {
      document.body.replaceChildren();
      const img = document.createElement("img");
      img.id = "img";
      img.src = url;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 900 });
      Object.defineProperty(img, "naturalHeight", { value: 1300 });
      mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
      document.body.append(img);
      return img;
    };

    // Page 1: user manually clicks M
    mountSinglePageImg("https://eh-example.test/g/100/page-1.jpg");
    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.order).toBe(0);
    // Simulate navigation teardown (disposes without clearing sessionStorage)
    dispose1();

    // Page 2: fresh initManga after full-page reload -> must auto-translate without clicking M
    const img2 = mountSinglePageImg("https://eh-example.test/g/100/page-2.jpg");
    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() => {
      expect(calls).toHaveLength(2);
      expect(img2.dataset.byokTranslated).toBe("1");
    });
    expect(calls[1]).toEqual({
      url: "https://eh-example.test/g/100/page-2.jpg",
      order: 1,
    });

    // User clicks M off on page 2 -> restores image & clears auto-follow session
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    expect(img2.dataset.byokTranslated).toBeUndefined();
    dispose2();

    // Page 3: fresh initManga must NOT auto-translate now that user turned M off
    mountSinglePageImg("https://eh-example.test/g/100/page-3.jpg");
    const dispose3 = initManga(createMangaContext());
    await new Promise((r) => setTimeout(r, 450));
    expect(calls).toHaveLength(2);
    dispose3();
  });

  it("never overwrites a newly swapped page with a stale in-flight translation and automatically translates the new page", async () => {
    const resolvers: Array<() => void> = [];
    const calls: string[] = [];
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{ ok: boolean; dataUrl: string; translatedCount: number }>(
          (resolve) => {
            const url = msg.imageUrl ?? "";
            calls.push(url);
            const idx = calls.length;
            resolvers.push(() =>
              resolve({
                ok: true,
                dataUrl: `data:image/webp;base64,TRANSLATED_${idx}`,
                translatedCount: 2,
              }),
            );
          },
        ),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://eh-example.test/g/200/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toEqual(["https://eh-example.test/g/200/page-1.jpg"]));

    // User flips to Page 2 while Page 1 is still in-flight
    img.src = "https://eh-example.test/g/200/page-2.jpg";

    // Page 1 response finally arrives -> must NOT overwrite Page 2, and must immediately queue Page 2
    resolvers[0]!();
    await vi.waitFor(() =>
      expect(calls).toEqual([
        "https://eh-example.test/g/200/page-1.jpg",
        "https://eh-example.test/g/200/page-2.jpg",
      ]),
    );
    expect(img.src).toBe("https://eh-example.test/g/200/page-2.jpg");

    // Page 2 finishes -> applied cleanly
    resolvers[1]!();
    await vi.waitFor(() => {
      expect(img.src).toBe("data:image/webp;base64,TRANSLATED_2");
      expect(img.dataset.byokTranslated).toBe("1");
    });

    dispose();
  });

  it("does not deadlock a replacement initManga instance on SPA pushState while prior request is in-flight", async () => {
    const resolvers: Array<() => void> = [];
    const calls: string[] = [];
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{ ok: boolean; dataUrl: string; translatedCount: number }>(
          (resolve) => {
            calls.push(msg.imageUrl ?? "");
            const idx = calls.length;
            resolvers.push(() =>
              resolve({
                ok: true,
                dataUrl: `data:image/webp;base64,SPA_REMOUNT_${idx}`,
                translatedCount: 1,
              }),
            );
          },
        ),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://spa-reader.test/ch/1/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    // SPA pushState disposes old instance while Page 1 request is still pending and swaps src
    dispose1();
    img.src = "https://spa-reader.test/ch/1/p2.jpg";

    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() =>
      expect(calls).toEqual([
        "https://spa-reader.test/ch/1/p1.jpg",
        "https://spa-reader.test/ch/1/p2.jpg",
      ]),
    );

    resolvers[0]!();
    resolvers[1]!();
    await vi.waitFor(() =>
      expect(img.src).toBe("data:image/webp;base64,SPA_REMOUNT_2"),
    );

    dispose2();
  });

  it("clears and restores sibling <picture><source srcset> around translated images and reads blob: URLs locally", async () => {
    const received: Array<{ imageUrl?: string; imageDataUrl?: string }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; imageDataUrl?: string }) => {
        received.push({
          imageUrl: msg.imageUrl,
          imageDataUrl: msg.imageDataUrl,
        });
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,PIC_TRANSLATED",
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
    } as unknown as Response);

    const picture = document.createElement("picture");
    const source = document.createElement("source");
    source.setAttribute("srcset", "https://cdn.test/p1.avif");
    const img = document.createElement("img");
    img.src = "blob:https://localhost/page-1-uuid";
    Object.defineProperty(img, "complete", { value: false, configurable: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    picture.append(source, img);
    document.body.append(picture);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(received[0]!.imageDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(source.getAttribute("srcset")).toBeNull();

    // Stop restores <source srcset> cleanly
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    expect(source.getAttribute("srcset")).toBe("https://cdn.test/p1.avif");

    fetchSpy.mockRestore();
    dispose();
  });

  it("distinguishes horizontal swipe manga carousels from multi-column cover grids and preserves 1x1 lazy data-url slices", async () => {
    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper: {
          isMultiColCoverGrid: (
            input: Array<{ top: number; left: number; width?: number }>,
          ) => boolean;
        };
      }
    ).BYOKMangaPageHelper;

    // Horizontal swipe reader (e.g. Cubari/Guya): full-page slides spaced across viewports
    expect(
      helper.isMultiColCoverGrid([
        { top: 0, left: 307, width: 915 },
        { top: 0, left: 1257, width: 844 },
        { top: 0, left: 2155, width: 879 },
        { top: 0, left: 3437, width: 144 },
        { top: 0, left: 4352, width: 144 },
        { top: 0, left: 5267, width: 144 },
      ]),
    ).toBe(false);

    // Real cover thumbnail grid (e.g. 3 covers side-by-side inside one viewport)
    expect(
      helper.isMultiColCoverGrid([
        { top: 20, left: 40, width: 240 },
        { top: 20, left: 310, width: 240 },
        { top: 20, left: 580, width: 240 },
      ]),
    ).toBe(true);

    // Mobile 390px viewport: allows full-width horizontal swipe slides while still blocking 3-col mobile cover grids
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    try {
      expect(
        helper.isMultiColCoverGrid([
          { top: 0, left: 0, width: 390 },
          { top: 0, left: 390, width: 390 },
          { top: 0, left: 780, width: 390 },
        ]),
      ).toBe(false);
      expect(
        helper.isMultiColCoverGrid([
          { top: 20, left: 10, width: 115 },
          { top: 20, left: 135, width: 115 },
          { top: 20, left: 260, width: 115 },
        ]),
      ).toBe(true);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        value: origInnerWidth,
        configurable: true,
      });
    }

    // 1x1 loaded placeholder with data-url (e.g. Webtoons) must be discovered via site rule
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,WEBTOON_OK",
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const origHref = window.location.href;
    window.history.replaceState({}, "", "/en/fantasy/demo/viewer");
    const list = document.createElement("div");
    list.id = "_imageList";
    const img = document.createElement("img");
    img.src = "https://webtoons-static.pstatic.net/image/bg_transparency.png";
    img.setAttribute("data-url", "https://webtoon-phinf.pstatic.net/slice-3.jpg");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 1 });
    Object.defineProperty(img, "naturalHeight", { value: 1 });
    mockRect(img, { left: 100, top: 2400, width: 700, height: 1140 });
    list.append(img);
    document.body.append(list);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() =>
      expect(calls).toContain("https://webtoon-phinf.pstatic.net/slice-3.jpg"),
    );

    dispose();
    window.history.replaceState({}, "", origHref);
  });

  it("clears stale imageRecords when SPA pushState remounts initManga after Page 1 already finished translating", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,DONE_PAGE_${calls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://spa-completed.test/ch/1/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => {
      expect(calls).toEqual(["https://spa-completed.test/ch/1/p1.jpg"]);
      expect(img.src).toBe("data:image/webp;base64,DONE_PAGE_1");
    });

    // SPA pushState disposes old initManga and reuses the same <img> for Page 2
    dispose1();
    img.src = "https://spa-completed.test/ch/1/p2.jpg";

    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() => {
      expect(calls).toEqual([
        "https://spa-completed.test/ch/1/p1.jpg",
        "https://spa-completed.test/ch/1/p2.jpg",
      ]);
      expect(img.src).toBe("data:image/webp;base64,DONE_PAGE_2");
    });

    dispose2();
  });

  it("supports interactive single-image picker on wrapped <picture> links for mobile browsers without context menus", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? 99 });
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,PICKED_SINGLE_IMG",
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const link = document.createElement("a");
    link.href = "https://danbooru.donmai.us/posts/12745069";
    let linkClicked = false;
    link.addEventListener("click", () => {
      linkClicked = true;
    });
    const picture = document.createElement("picture");
    const source = document.createElement("source");
    source.setAttribute("srcset", "https://cdn.donmai.us/sample/single.webp");
    const img = document.createElement("img");
    img.id = "image";
    img.src = "https://cdn.donmai.us/sample/single.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 850 });
    Object.defineProperty(img, "naturalHeight", { value: 1006 });
    mockRect(img, { left: 8, top: 25, width: 345, height: 408 });
    picture.append(source, img);
    link.append(picture);
    document.body.append(link);

    const dispose = initManga(createMangaContext());

    // Enter picker mode via float-ball custom event
    window.dispatchEvent(new CustomEvent("byok:pick-manga-image", { cancelable: true }));
    expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

    // Tap the wrapped image -> intercepts link navigation, removes banner, translates ONLY this image, clears <source srcset>
    const clickEv = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 160,
    });
    img.dispatchEvent(clickEv);

    expect(linkClicked).toBe(false);
    expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();
    await vi.waitFor(() => {
      expect(calls).toEqual([
        { url: "https://cdn.donmai.us/sample/single.jpg", order: -1 },
      ]);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(source.getAttribute("srcset")).toBeNull();

    // Pick the same translated image again -> restores original image and <source srcset>
    window.dispatchEvent(new CustomEvent("byok:pick-manga-image", { cancelable: true }));
    img.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }),
    );
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(source.getAttribute("srcset")).toBe("https://cdn.donmai.us/sample/single.webp");

    // Verify booru single-image selector rule matches danbooru.donmai.us
    const danbooruRules = getMangaSiteSelectorRules("danbooru.donmai.us");
    expect(danbooruRules.some((r) => r.imageSelectors.includes("img#image"))).toBe(true);

    dispose();
  });

  it("does not misclassify layout wrappers like .sidebar-container as bad manga ancestors while still excluding real sidebars", () => {
    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper: {
          isBadMangaAncestor: (el: Element | null) => boolean;
        };
      }
    ).BYOKMangaPageHelper;

    // Danbooru-style layout: <div class="sidebar-container"> wraps both <aside id="sidebar"> and <section id="content">
    const wrapper = document.createElement("div");
    wrapper.className = "sidebar-container flex sm:flex-col gap-3";
    const aside = document.createElement("aside");
    aside.id = "sidebar";
    const sidebarImg = document.createElement("img");
    aside.append(sidebarImg);

    const content = document.createElement("section");
    content.id = "content";
    const imgContainer = document.createElement("section");
    imgContainer.className = "image-container note-container";
    const picture = document.createElement("picture");
    const mainImg = document.createElement("img");
    mainImg.id = "image";
    picture.append(mainImg);
    imgContainer.append(picture);
    content.append(imgContainer);

    wrapper.append(aside, content);
    document.body.append(wrapper);

    expect(helper.isBadMangaAncestor(mainImg)).toBe(false);
    expect(helper.isBadMangaAncestor(sidebarImg)).toBe(true);

    // Real sidebar div without <aside> tag must still be excluded
    const divSidebar = document.createElement("div");
    divSidebar.className = "sidebar-box";
    const divSidebarImg = document.createElement("img");
    divSidebar.append(divSidebarImg);
    document.body.append(divSidebar);
    expect(helper.isBadMangaAncestor(divSidebarImg)).toBe(true);
  });

  it("enforces point-in-rect for overlays, exempts own float-ball UI, handles Escape/drag, and auto-detects narrow mobile chapters", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,PICKED_TARGET",
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    // P1 #1: distant sibling banner must NOT be picked when tapping overlay over comic image
    const main = document.createElement("main");
    const banner = document.createElement("img");
    banner.src = "https://cdn.test/banner.jpg";
    mockRect(banner, { left: 0, top: 0, width: 600, height: 120 });

    const content = document.createElement("div");
    const pic = document.createElement("picture");
    const comic = document.createElement("img");
    comic.src = "https://cdn.test/comic-page.jpg";
    mockRect(comic, { left: 10, top: 200, width: 340, height: 480 });
    pic.append(comic);

    const overlay = document.createElement("div");
    const noteSpan = document.createElement("span");
    overlay.append(noteSpan);
    content.append(pic, overlay);
    main.append(banner, content);

    // P1 #2: float-ball UI host sitting over the comic image
    const floatHost = document.createElement("div");
    floatHost.dataset.imt = "float-ball";
    const floatBtn = document.createElement("button");
    let floatBtnClicked = false;
    floatBtn.addEventListener("click", () => {
      floatBtnClicked = true;
    });
    floatHost.append(floatBtn);
    document.body.append(main, floatHost);

    const origElementsFromPoint = document.elementsFromPoint;
    document.elementsFromPoint = vi.fn(() => [
      noteSpan,
      overlay,
      content,
      main,
      document.body,
    ]);

    const dispose = initManga(createMangaContext());
    try {
      // Enter picker via runtime message
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

      // Clicking BYOK's own float-ball button must NOT be intercepted
      floatBtn.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 100, clientY: 300 }),
      );
      expect(floatBtnClicked).toBe(true);
      expect(calls).toHaveLength(0);

      // Escape cancels picker and stops propagation to page listeners
      let pageGotEscape = false;
      const onPageKey = () => {
        pageGotEscape = true;
      };
      window.addEventListener("keydown", onPageKey);
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      window.removeEventListener("keydown", onPageKey);
      expect(pageGotEscape).toBe(false);
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();

      // Re-enter picker and tap overlay over comic -> must pick comic, NOT distant banner
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      noteSpan.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 120, clientY: 340 }),
      );
      await vi.waitFor(() => {
        expect(calls).toEqual(["https://cdn.test/comic-page.jpg"]);
      });

      // P2 #4: narrow mobile viewport (361px) strictChapter auto-detection
      const helper = (
        globalThis as unknown as {
          BYOKMangaPageHelper: {
            discoverMangaImagesSmart: (
              rule: null,
              opts: { strictChapter?: boolean },
            ) => HTMLImageElement[];
          };
        }
      ).BYOKMangaPageHelper;
      const origInnerWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 361, configurable: true });
      try {
        const chapterBox = document.createElement("div");
        for (let i = 0; i < 4; i++) {
          const p = document.createElement("img");
          p.src = `https://cdn.test/mobile-ch-p${i + 1}.jpg`;
          Object.defineProperty(p, "complete", { value: true });
          Object.defineProperty(p, "naturalWidth", { value: 340 });
          Object.defineProperty(p, "naturalHeight", { value: 500 });
          mockRect(p, { left: 10, top: i * 520, width: 340, height: 500 });
          chapterBox.append(p);
        }
        document.body.append(chapterBox);
        const found = helper.discoverMangaImagesSmart(null, { strictChapter: true });
        expect(found).toHaveLength(4);
      } finally {
        Object.defineProperty(window, "innerWidth", {
          value: origInnerWidth,
          configurable: true,
        });
      }
    } finally {
      document.elementsFromPoint = origElementsFromPoint;
      dispose();
    }
  });

  it("integrates with Comic Looms open Shadow DOM (#ehvp-base) waterfall, handles virtualization cache hits, and blocks viewer mouseup in picker", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,CL_${calls.length}`,
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
    } as unknown as Response);

    // Host page has a hidden image + next link (must NOT be translated or lookahead-fetched when Comic Looms is open)
    const hostImg = document.createElement("img");
    hostImg.src = "https://host.test/hidden-bg.jpg";
    mockRect(hostImg, { left: 0, top: 0, width: 900, height: 1200 });
    const hostNext = document.createElement("a");
    hostNext.id = "next";
    hostNext.href = "/page-2";
    document.body.append(hostImg, hostNext);

    // Mount Comic Looms #ehvp-base sibling after document.body with open Shadow DOM
    const ehvpBase = document.createElement("div");
    ehvpBase.id = "ehvp-base";
    document.body.after(ehvpBase);
    const sr = ehvpBase.attachShadow({ mode: "open" });
    const root = document.createElement("div");
    root.className = "ehvp-root";

    const grid = document.createElement("div");
    grid.id = "full-view-grid";
    const thumb = document.createElement("img");
    thumb.src = "https://host.test/thumb-1.jpg";
    grid.append(thumb);

    const frame = document.createElement("div");
    frame.id = "big-img-frame";
    let frameClosedByMouseUp = false;
    frame.addEventListener("mouseup", () => {
      frameClosedByMouseUp = true;
    });
    const container = document.createElement("div");
    container.className = "bifm-container bifm-container-vert";

    const slot0 = document.createElement("div");
    slot0.setAttribute("d-index", "0");
    const clImg0 = document.createElement("img");
    clImg0.src = "blob:https://localhost/cl-page-0";
    Object.defineProperty(clImg0, "complete", { value: true });
    Object.defineProperty(clImg0, "naturalWidth", { value: 900 });
    Object.defineProperty(clImg0, "naturalHeight", { value: 1300 });
    mockRect(clImg0, { left: 100, top: 0, width: 900, height: 1300 });
    slot0.append(clImg0);

    // Slot 1 initially has Comic Looms 1x1 gif placeholder
    const slot1 = document.createElement("div");
    slot1.setAttribute("d-index", "1");
    const placeholder1 = document.createElement("img");
    placeholder1.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
    slot1.append(placeholder1);

    container.append(slot0, slot1);
    frame.append(container);
    root.append(grid, frame);
    sr.append(root);

    const dispose = initManga(createMangaContext());
    try {
      // Turn on M -> translates ONLY Comic Looms big image 0 (ignores thumbnail & host bg & skips placeholder)
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(calls).toEqual(["blob:https://localhost/cl-page-0"]);
        expect(clImg0.dataset.byokTranslated).toBe("1");
      });

      // Comic Looms finishes downloading page 1 and swaps placeholder -> real blob img
      slot1.innerHTML = "";
      const clImg1 = document.createElement("img");
      clImg1.src = "blob:https://localhost/cl-page-1";
      Object.defineProperty(clImg1, "complete", { value: true });
      Object.defineProperty(clImg1, "naturalWidth", { value: 900 });
      Object.defineProperty(clImg1, "naturalHeight", { value: 1300 });
      mockRect(clImg1, { left: 100, top: 1320, width: 900, height: 1300 });
      slot1.append(clImg1);

      await vi.waitFor(() => {
        expect(calls).toEqual([
          "blob:https://localhost/cl-page-0",
          "blob:https://localhost/cl-page-1",
        ]);
        expect(clImg1.dataset.byokTranslated).toBe("1");
      });

      // Virtual scroll unmounts slot 0 and later re-mounts a fresh <img> with the same blob URL -> instant cache hit, zero extra sendMessage
      slot0.innerHTML = "";
      const clImg0Remount = document.createElement("img");
      clImg0Remount.src = "blob:https://localhost/cl-page-0";
      Object.defineProperty(clImg0Remount, "complete", { value: true });
      Object.defineProperty(clImg0Remount, "naturalWidth", { value: 900 });
      Object.defineProperty(clImg0Remount, "naturalHeight", { value: 1300 });
      mockRect(clImg0Remount, { left: 100, top: 0, width: 900, height: 1300 });
      slot0.append(clImg0Remount);

      await vi.waitFor(() => {
        expect(clImg0Remount.dataset.byokTranslated).toBe("1");
        expect(clImg0Remount.src).toBe("data:image/webp;base64,CL_1");
      });
      expect(calls).toHaveLength(2);

      // Picker mode on Comic Looms big image must block mouseup so Comic Looms viewer does not close
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      clImg0Remount.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, cancelable: true, composed: true, clientX: 200, clientY: 200 }),
      );
      expect(frameClosedByMouseUp).toBe(false);
    } finally {
      dispose();
      ehvpBase.remove();
      fetchSpy.mockRestore();
    }
  });

  it("rolls single-page lookahead forward across AJAX DOM img replacement (pages 1..5) with monotonic pageOrder", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -99 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,ROLL_${calls.length}`,
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const m = url.match(/\/roll-(\d+)/);
      const n = m ? Number(m[1]) : 0;
      if (n >= 2 && n <= 5) {
        const nextAnchor = n < 5 ? `<a id="next" href="/roll-${n + 1}">Next</a>` : "";
        return {
          ok: true,
          headers: new Headers({ "content-type": "text/html" }),
          text: async () =>
            `<html><body>${nextAnchor}<img id="img" src="https://rolling.test/p${n}.jpg" /></body></html>`,
        } as unknown as Response;
      }
      return { ok: false, headers: new Headers(), text: async () => "" } as unknown as Response;
    });

    const origHref = window.location.href;
    window.history.replaceState({}, "", "/roll-1");
    const box = document.createElement("div");
    box.id = "i3";
    const nextLink = document.createElement("a");
    nextLink.id = "next";
    nextLink.href = "/roll-2";
    const img1 = document.createElement("img");
    img1.id = "img";
    img1.src = "https://rolling.test/p1.jpg";
    Object.defineProperty(img1, "complete", { value: true });
    Object.defineProperty(img1, "naturalWidth", { value: 900 });
    Object.defineProperty(img1, "naturalHeight", { value: 1300 });
    mockRect(img1, { left: 100, top: 20, width: 900, height: 1300 });
    box.append(img1);
    document.body.append(nextLink, box);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      // Page 1 triggers lookahead for pages 2, 3, 4 (all with non-negative monotonic pageOrder)
      await vi.waitFor(
        () => {
          const urls = calls.map((c) => c.url);
          expect(urls).toContain("https://rolling.test/p1.jpg");
          expect(urls).toContain("https://rolling.test/p2.jpg");
          expect(urls).toContain("https://rolling.test/p3.jpg");
          expect(urls).toContain("https://rolling.test/p4.jpg");
        },
        { timeout: 4000 },
      );
      expect(calls.every((c) => c.order >= 0)).toBe(true);

      // Simulate E-Hentai AJAX #i3 innerHTML DOM replacement to Page 2 (brand new <img> node)
      window.history.replaceState({}, "", "/roll-2");
      nextLink.href = "/roll-3";
      box.innerHTML = "";
      const img2 = document.createElement("img");
      img2.id = "img";
      img2.src = "https://rolling.test/p2.jpg";
      Object.defineProperty(img2, "complete", { value: true });
      Object.defineProperty(img2, "naturalWidth", { value: 900 });
      Object.defineProperty(img2, "naturalHeight", { value: 1300 });
      mockRect(img2, { left: 100, top: 20, width: 900, height: 1300 });
      box.append(img2);

      // Page 2 hits pageUrlCache immediately AND rolling lookahead advances past 3 & 4 to prefetch Page 5!
      await vi.waitFor(
        () => {
          expect(img2.dataset.byokTranslated).toBe("1");
          expect(calls.map((c) => c.url)).toContain("https://rolling.test/p5.jpg");
        },
        { timeout: 4000 },
      );
      // Page 2 was NOT translated a second time
      expect(calls.filter((c) => c.url === "https://rolling.test/p2.jpg")).toHaveLength(1);
    } finally {
      dispose();
      fetchSpy.mockRestore();
      window.history.replaceState({}, "", origHref);
    }
  });

  it("tracks translated Comic Looms virtualized pages across unmount and exports them as ZIP in d-index order", async () => {
    const webpA = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page0")}`;
    const webpB = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page1")}`;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => ({
      ok: true,
      dataUrl: msg.imageUrl?.includes("p0") ? webpA : webpB,
      translatedCount: 1,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const clHost = document.createElement("div");
    clHost.id = "ehvp-base";
    const clShadow = clHost.attachShadow({ mode: "open" });
    const clRoot = document.createElement("div");
    clRoot.className = "ehvp-root";
    const bigFrame = document.createElement("div");
    bigFrame.id = "big-img-frame";
    const container = document.createElement("div");
    container.className = "bifm-container";

    const img0 = document.createElement("img");
    img0.setAttribute("d-index", "0");
    img0.src = "https://cl-export.test/p0.jpg";
    Object.defineProperty(img0, "complete", { value: true });
    Object.defineProperty(img0, "naturalWidth", { value: 900 });
    Object.defineProperty(img0, "naturalHeight", { value: 1200 });
    container.append(img0);
    bigFrame.append(container);
    clRoot.append(bigFrame);
    clShadow.append(clRoot);
    document.body.append(clHost);

    const exportCounts: number[] = [];
    const onState = (e: Event) => {
      exportCounts.push((e as CustomEvent<{ count: number }>).detail.count);
    };
    window.addEventListener("byok:manga-export-state", onState);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:export-zip-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img0.dataset.byokTranslated).toBe("1");
      });
      expect(exportCounts.at(-1)).toBe(1);

      // Virtualized scroll: unmount img0 and mount img1 (d-index="1")
      img0.remove();
      const img1 = document.createElement("img");
      img1.setAttribute("d-index", "1");
      img1.src = "https://cl-export.test/p1.jpg";
      Object.defineProperty(img1, "complete", { value: true });
      Object.defineProperty(img1, "naturalWidth", { value: 900 });
      Object.defineProperty(img1, "naturalHeight", { value: 1200 });
      container.append(img1);

      await vi.waitFor(() => {
        expect(img1.dataset.byokTranslated).toBe("1");
      });
      // Both unmounted page 0 and mounted page 1 remain exportable!
      expect(exportCounts.at(-1)).toBe(2);

      // Trigger ZIP export via float-ball custom event
      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(capturedBlob).not.toBeNull();
      });
      expect(capturedBlob!.type).toBe("application/zip");
      expect(clickSpy).toHaveBeenCalledTimes(1);

      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      // Verify ZIP magic bytes and both filenames 001.webp + 002.webp
      expect(zipBuf[0]).toBe(0x50);
      expect(zipBuf[1]).toBe(0x4b);
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii.indexOf("page0")).toBeLessThan(ascii.indexOf("page1"));
    } finally {
      dispose();
      window.removeEventListener("byok:manga-export-state", onState);
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("does not collide normal-site [data-index] wrappers with Comic Looms keys and stops active picker before exporting", async () => {
    const webp1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 norm1")}`;
    const webp2 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 norm2")}`;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => ({
      ok: true,
      dataUrl: msg.imageUrl?.includes("n1") ? webp1 : webp2,
      translatedCount: 1,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    // Normal site wrapper with data-index="0" containing two separate pages
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-index", "0");
    const img1 = document.createElement("img");
    img1.src = "https://normal-site.test/n1.jpg";
    const img2 = document.createElement("img");
    img2.src = "https://normal-site.test/n2.jpg";
    for (const im of [img1, img2]) {
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 900 });
      Object.defineProperty(im, "naturalHeight", { value: 1300 });
      mockRect(im, { left: 20, top: 20, width: 900, height: 1300 });
    }
    wrapper.append(img1, img2);
    document.body.append(wrapper);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:normal-zip-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img1.dataset.byokTranslated).toBe("1");
        expect(img2.dataset.byokTranslated).toBe("1");
      });

      // Enter image picker mode, then trigger export -> picker must close cleanly so download is not blocked
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(capturedBlob).not.toBeNull();
      });
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii).toContain("norm1");
      expect(ascii).toContain("norm2");
    } finally {
      dispose();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("refuses local same-origin placeholder capture when expectedRealUrl differs and fills white background before JPEG capture", () => {
    const img = document.createElement("img");
    img.src = `${window.location.origin}/images/placeholder.png`;
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 400 });
    Object.defineProperty(img, "naturalHeight", { value: 600 });

    // Mismatched expectedRealUrl (e.g. from data-src) -> must NOT capture placeholder!
    expect(
      tryCaptureDataUrlLocally(img, `${window.location.origin}/images/real-page.png`),
    ).toBe("");

    // Matching same-origin URL -> fills #ffffff and zeroes canvas in finally
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const canvasRef = { width: 0, height: 0 };
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag === "canvas") {
        return {
          get width() {
            return canvasRef.width;
          },
          set width(v: number) {
            canvasRef.width = v;
          },
          get height() {
            return canvasRef.height;
          },
          set height(v: number) {
            canvasRef.height = v;
          },
          getContext: () => ({
            fillStyle: "",
            fillRect,
            drawImage,
          }),
          toDataURL: () => "data:image/jpeg;base64,CAPTURED_OK",
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    }) as typeof document.createElement);

    const out = tryCaptureDataUrlLocally(
      img,
      `${window.location.origin}/images/placeholder.png`,
    );
    expect(out).toBe("data:image/jpeg;base64,CAPTURED_OK");
    expect(fillRect).toHaveBeenCalledWith(0, 0, 400, 600);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(canvasRef.width).toBe(0);
    expect(canvasRef.height).toBe(0);
  });

  it("preserves Comic Looms exports across live config refresh, hits cl:idx cache, handles Alt-peek safely, and rescans on imt:spa-url-changed", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,CL_PERSIST_${calls.length}`,
        translatedCount: 1,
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

    const clHost = document.createElement("div");
    clHost.id = "ehvp-base";
    const clShadow = clHost.attachShadow({ mode: "open" });
    const clRoot = document.createElement("div");
    clRoot.className = "ehvp-root";
    const bigFrame = document.createElement("div");
    bigFrame.id = "big-img-frame";
    const container = document.createElement("div");
    container.className = "bifm-container";

    const img0 = document.createElement("img");
    img0.setAttribute("d-index", "0");
    img0.src = "https://cl-persist.test/page-0.jpg";
    Object.defineProperty(img0, "complete", { value: true });
    Object.defineProperty(img0, "naturalWidth", { value: 900 });
    Object.defineProperty(img0, "naturalHeight", { value: 1300 });
    mockRect(img0, { left: 100, top: 20, width: 900, height: 1300 });
    container.append(img0);
    bigFrame.append(container);
    clRoot.append(bigFrame);
    clShadow.append(clRoot);
    document.body.append(clHost);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(img0.dataset.byokTranslated).toBe("1"));
    expect(calls).toHaveLength(1);

    // Unmount img0 (virtual scroll) and simulate live config refresh (dispose + re-init)
    img0.remove();
    dispose1();

    const dispose2 = initManga(createMangaContext());
    expect(
      (window as Window & { __byokMangaExportCount?: number })
        .__byokMangaExportCount,
    ).toBe(1);

    // Remount d-index="0" with a brand new blob URL -> auto-follow chapter observer hits cl:0 session export cache with 0 extra background calls
    const img0Again = document.createElement("img");
    img0Again.setAttribute("d-index", "0");
    img0Again.src = "blob:https://localhost/recreated-blob-0";
    Object.defineProperty(img0Again, "complete", { value: true });
    Object.defineProperty(img0Again, "naturalWidth", { value: 900 });
    Object.defineProperty(img0Again, "naturalHeight", { value: 1300 });
    mockRect(img0Again, { left: 100, top: 20, width: 900, height: 1300 });
    container.append(img0Again);

    await vi.waitFor(() => {
      expect(img0Again.dataset.byokTranslated).toBe("1");
      expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");
    });
    expect(calls).toHaveLength(1);

    // Alt-peek ignored when target is INPUT, works via bounding-box fallback, and restores on visibilitychange
    document.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 200, clientY: 200 }),
    );
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", bubbles: true }),
    );
    expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");

    const origEfp = document.elementsFromPoint;
    document.elementsFromPoint = vi.fn(() => [document.body]);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", bubbles: true }),
    );
    expect(img0Again.src).toBe("blob:https://localhost/recreated-blob-0");

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.elementsFromPoint = origEfp;

    // imt:spa-url-changed message triggers rescan cleanly
    const img1 = document.createElement("img");
    img1.setAttribute("d-index", "1");
    img1.src = "https://cl-persist.test/page-1.jpg";
    Object.defineProperty(img1, "complete", { value: true });
    Object.defineProperty(img1, "naturalWidth", { value: 900 });
    Object.defineProperty(img1, "naturalHeight", { value: 1300 });
    container.append(img1);
    runtimeListener?.({ type: "imt:spa-url-changed" });
    await vi.waitFor(() => expect(img1.dataset.byokTranslated).toBe("1"));

    dispose2();
    clHost.remove();
  });

  it("force re-translates an already-translated image via context menu and picker bypass toggle using realOrigSrc with empty imageDataUrl for HTTP(S)", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const sentMsgs: Array<Record<string, unknown>> = [];
    let callNum = 0;
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      sentMsgs.push(msg);
      callNum += 1;
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,FORCE_TRANS_V${callNum}`,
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

    const origUrl = `${window.location.origin}/chapter-force/page-1.jpg`;
    const img = document.createElement("img");
    img.src = origUrl;
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 40, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    try {
      // 1. Initial normal translation via context menu
      img.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
      );
      runtimeListener!({
        type: "byok_context_translate_image",
        srcUrl: origUrl,
      });
      await vi.waitFor(() => {
        expect(img.dataset.byokTranslated).toBe("1");
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V1");
      });
      expect(sentMsgs).toHaveLength(1);
      expect(sentMsgs[0]!.bypassCache).toBeUndefined();

      // 2. Context-menu force re-translate on ALREADY translated image (src is data:image/webp)
      img.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
      );
      runtimeListener!({
        type: "byok_context_translate_image",
        srcUrl: img.src,
        bypassCache: true,
      });
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V2");
      });
      expect(sentMsgs).toHaveLength(2);
      expect(sentMsgs[1]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: origUrl,
        imageDataUrl: "",
        bypassCache: true,
      });

      // 3. Picker mode with bypassCache toggle ON re-translates ALREADY translated image instead of restoring
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      const banner = document.querySelector<HTMLElement>(
        '[data-byok="manga-picker-banner"]',
      );
      expect(banner).not.toBeNull();
      const bypassBtn = banner!.querySelector<HTMLButtonElement>(
        '[data-byok-picker-bypass="1"]',
      );
      expect(bypassBtn).not.toBeNull();
      expect(bypassBtn!.getAttribute("aria-pressed")).toBe("false");

      bypassBtn!.click();
      expect(bypassBtn!.getAttribute("aria-pressed")).toBe("true");
      // Banner must stay open when toggling bypass
      expect(
        document.querySelector('[data-byok="manga-picker-banner"]'),
      ).not.toBeNull();

      img.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }),
      );
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V3");
      });
      expect(sentMsgs).toHaveLength(3);
      expect(sentMsgs[2]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: origUrl,
        imageDataUrl: "",
        bypassCache: true,
      });

      // 4. Re-opening picker resets toggle to false, and tapping translated image restores original
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      const bypassBtn2 = document.querySelector<HTMLButtonElement>(
        '[data-byok-picker-bypass="1"]',
      );
      expect(bypassBtn2?.getAttribute("aria-pressed")).toBe("false");
      img.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }),
      );
      expect(img.dataset.byokTranslated).toBeUndefined();
      expect(img.src).toBe(origUrl);
    } finally {
      dispose();
    }
  });

  it("includes wordless chapter pages (e.g. cover) in chapter export order while keeping export count 0 when a chapter has only wordless pages", async () => {
    const webpCover = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 cover0")}`;
    const webpPage1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page1t")}`;
    const webpOnly0 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 only0w")}`;
    const webpOnly1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 only1w")}`;

    let mode: "only-wordless" | "mixed" = "only-wordless";
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (mode === "only-wordless") {
        return {
          ok: true,
          dataUrl: msg.imageUrl?.includes("w0") ? webpOnly0 : webpOnly1,
          translatedCount: 0,
        };
      }
      if (msg.imageUrl?.includes("cover")) {
        return { ok: true, dataUrl: webpCover, translatedCount: 0 };
      }
      return { ok: true, dataUrl: webpPage1, translatedCount: 2 };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const exportCounts: number[] = [];
    const onState = (e: Event) => {
      exportCounts.push((e as CustomEvent<{ count: number }>).detail.count);
    };
    window.addEventListener("byok:manga-export-state", onState);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:wordless-export-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const makeImg = (src: string, top: number) => {
      const im = document.createElement("img");
      im.src = src;
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 800 });
      Object.defineProperty(im, "naturalHeight", { value: 1200 });
      mockRect(im, { left: 40, top, width: 800, height: 1200 });
      return im;
    };

    // Part 1: Chapter with ONLY wordless pages -> export count stays 0 and export does not download
    const wrapWordless = document.createElement("div");
    wrapWordless.append(
      makeImg("https://wordless-only.test/w0.jpg", 0),
      makeImg("https://wordless-only.test/w1.jpg", 1220),
    );
    document.body.append(wrapWordless);

    const dispose1 = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 20));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(0);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      expect(capturedBlob).toBeNull();
      expect(clickSpy).not.toHaveBeenCalled();
    } finally {
      dispose1();
      wrapWordless.remove();
      window.sessionStorage.clear();
    }

    // Part 2: Chapter with page 0 wordless cover (translatedCount: 0) + page 1 translated (translatedCount: 2)
    mode = "mixed";
    sendMessage.mockClear();
    const wrapMixed = document.createElement("div");
    const coverImg = makeImg("https://mixed-chapter.test/cover.jpg", 0);
    const page1Img = makeImg("https://mixed-chapter.test/page1.jpg", 1220);
    wrapMixed.append(coverImg, page1Img);
    document.body.append(wrapMixed);

    const dispose2 = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(sendMessage).toHaveBeenCalledTimes(2);
        expect(page1Img.dataset.byokTranslated).toBe("1");
      });
      expect(coverImg.dataset.byokTranslated).toBeUndefined();
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(2);
      expect(exportCounts.at(-1)).toBe(2);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(capturedBlob).not.toBeNull());
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii.indexOf("cover0")).toBeGreaterThan(-1);
      expect(ascii.indexOf("page1t")).toBeGreaterThan(-1);
      expect(ascii.indexOf("cover0")).toBeLessThan(ascii.indexOf("page1t"));

      // Restoring chapter clears both wordless and translated export records
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(0);
    } finally {
      dispose2();
      wrapMixed.remove();
      window.removeEventListener("byok:manga-export-state", onState);
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("never evicts a translated export page for an incoming wordless page at capacity and blocks orphaned data-byok-translated data URLs from VLM re-entry", async () => {
    const mkWebp = (tag: string) =>
      `data:image/webp;base64,${btoa(`RIFF\x10\x00\x00\x00WEBPVP8 ${tag}`)}`;

    let runtimeListener: ((msg: unknown) => void) | undefined;
    let resolveWordless!: (val: unknown) => void;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      const m = msg.imageUrl?.match(/trans-(\d+)\.jpg$/);
      if (m) {
        return {
          ok: true,
          dataUrl: mkWebp(`TP${m[1]}`),
          translatedCount: 1,
        };
      }
      return await new Promise((resolve) => {
        resolveWordless = resolve;
      });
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

    const wrap = document.createElement("div");
    const transImgs: HTMLImageElement[] = [];
    for (let i = 0; i < 160; i++) {
      const im = document.createElement("img");
      im.src = `https://evict-guard.test/trans-${i}.jpg`;
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 800 });
      Object.defineProperty(im, "naturalHeight", { value: 1200 });
      mockRect(im, { left: 20, top: i * 1220, width: 800, height: 1200 });
      wrap.append(im);
      transImgs.push(im);
    }
    const wordlessImg = document.createElement("img");
    wordlessImg.src = "https://evict-guard.test/wordless-160.jpg";
    Object.defineProperty(wordlessImg, "complete", { value: true });
    Object.defineProperty(wordlessImg, "naturalWidth", { value: 800 });
    Object.defineProperty(wordlessImg, "naturalHeight", { value: 1200 });
    mockRect(wordlessImg, { left: 20, top: 160 * 1220, width: 800, height: 1200 });
    wrap.append(wordlessImg);
    document.body.append(wrap);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:evict-guard-zip";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const ctx = createMangaContext();
    ctx.config.manga.concurrency = 200;
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(
        () => {
          expect(
            (window as Window & { __byokMangaExportCount?: number })
              .__byokMangaExportCount,
          ).toBe(160);
          expect(typeof resolveWordless).toBe("function");
        },
        { timeout: 4000 },
      );

      // Incoming 161st wordless page must be skipped instead of evicting trans-0
      resolveWordless({
        ok: true,
        dataUrl: mkWebp("WL_EXTRA"),
        translatedCount: 0,
      });
      await new Promise((r) => setTimeout(r, 30));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(160);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(capturedBlob).not.toBeNull());
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("TP0");
      expect(ascii).toContain("TP159");
      expect(ascii).not.toContain("WL_EXTRA");

      // Orphaned data-byok-translated="1" (not in imageRecords) with data:image/ src must never re-enter VLM
      const orphanImg = document.createElement("img");
      orphanImg.dataset.byokTranslated = "1";
      orphanImg.src = "data:image/webp;base64,ORPHAN_TRANSLATED_PIXELS";
      Object.defineProperty(orphanImg, "complete", { value: true });
      Object.defineProperty(orphanImg, "naturalWidth", { value: 800 });
      Object.defineProperty(orphanImg, "naturalHeight", { value: 1200 });
      mockRect(orphanImg, { left: 20, top: 200000, width: 800, height: 1200 });
      document.body.append(orphanImg);

      sendMessage.mockClear();
      orphanImg.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 200100 }),
      );
      runtimeListener?.({
        type: "byok_context_translate_image",
        srcUrl: orphanImg.src,
        bypassCache: true,
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      dispose();
      wrap.remove();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });
});
