import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../shared/config";

const mockConfig = structuredClone(DEFAULT_CONFIG);
mockConfig.manga.enabled = true;
mockConfig.services["openai-compatible"].apiKey = "test-key";
mockConfig.services["openai-compatible"].model = "gpt-4o-mini";

vi.mock("../shared/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/config")>();
  return {
    ...actual,
    loadConfig: vi.fn(async () => mockConfig),
  };
});

vi.mock("../shared/byok-debug", () => ({
  appendByokLog: vi.fn(async () => undefined),
  clearByokLogs: vi.fn(async () => undefined),
  getByokLogs: vi.fn(async () => ({ logs: [] })),
  probeByokFileSink: vi.fn(async () => ({ ok: false })),
  setByokFileSink: vi.fn(async () => ({ ok: false })),
}));

vi.mock("webextension-polyfill", () => ({
  default: {
    tabs: { query: vi.fn(async () => []), sendMessage: vi.fn(async () => undefined) },
  },
}));

describe("manga-service background cache & in-flight deduplication", () => {
  let listener: (
    msg: unknown,
    sender: { tab?: { id?: number; url?: string; incognito?: boolean } },
    sendResponse: (res: unknown) => void,
  ) => boolean;
  let offscreenSendMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    offscreenSendMock = vi.fn();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      contextMenus: {
        create: vi.fn(),
        onClicked: { addListener: vi.fn() },
      },
      offscreen: {
        createDocument: vi.fn(async () => undefined),
      },
      runtime: {
        getURL: (p: string) => `chrome-extension://test/${p}`,
        getContexts: vi.fn(async () => [{ contextType: "OFFSCREEN_DOCUMENT" }]),
        sendMessage: offscreenSendMock,
        onMessage: {
          addListener: vi.fn((fn) => {
            listener = fn;
          }),
        },
      },
    };
    const mod = await import("./manga-service");
    mod.purgeBgMangaMemoryCache(0);
    mod.registerMangaBackgroundHandlers();
  });

  const dispatch = (
    msg: Record<string, unknown>,
    sender: { tab?: { id?: number; url?: string; incognito?: boolean } } = {},
  ) =>
    new Promise<Record<string, unknown>>((resolve) => {
      listener(msg, sender, (res) => resolve(res as Record<string, unknown>));
    });

  it("deduplicates concurrent in-flight translations, serves cached results, bypasses cache in Incognito, and respects purge", async () => {
    let resolveFirst!: (val: unknown) => void;
    offscreenSendMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const p1 = dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    const p2 = dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });

    await vi.waitFor(() => expect(offscreenSendMock).toHaveBeenCalledTimes(1));
    resolveFirst({ ok: true, dataUrl: "data:image/webp;base64,DONE1", translatedCount: 2 });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(r2.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // Subsequent normal request hits memory cache without calling offscreen
    const r3 = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    expect(r3.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // Incognito tab must bypass shared memory cache
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,INCOG",
      translatedCount: 1,
    });
    const rIncog = await dispatch(
      {
        type: "byok_translate_manga_image",
        imageUrl: "https://cdn.test/page-1.jpg",
        imageDataUrl: "data:image/png;base64,AAA",
        pageUrl: "https://cdn.test/1",
        pageOrder: 1,
      },
      { tab: { incognito: true } },
    );
    expect(rIncog.dataUrl).toBe("data:image/webp;base64,INCOG");
    expect(offscreenSendMock).toHaveBeenCalledTimes(2);

    // Purge invalidates memory cache
    offscreenSendMock.mockResolvedValueOnce({ ok: true, removed: 1 });
    await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 0 });
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,FRESH",
      translatedCount: 1,
    });
    const rAfterPurge = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    expect(rAfterPurge.dataUrl).toBe("data:image/webp;base64,FRESH");
  });
});
