import { afterEach, describe, expect, it, vi } from "vitest";

const messageListeners = new Set<(message: unknown) => unknown>();
const browserMock = vi.hoisted(() => ({
  runtime: {
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    sendMessage: vi.fn(async () => ({})),
    onMessage: {
      addListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.add(listener),
      ),
      removeListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.delete(listener),
      ),
    },
  },
}));
vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import type { FeatureContext } from "../../src/content/features/context";
import {
  buildBilingualSrtWithBom,
  initSubtitles,
  isDomesticChineseVideoSite,
  TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE,
  YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS,
} from "../../src/content/features/subtitle";

function setTestUrl(url: string): () => void {
  const original = window.location.href;
  const descriptor = Object.getOwnPropertyDescriptor(window, "location");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(window, "location", descriptor);
    } else {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(original),
      });
    }
  };
}

function createPlayableVideo(): HTMLVideoElement {
  const container = document.createElement("div");
  const video = document.createElement("video");
  video.getBoundingClientRect = () =>
    ({
      width: 640,
      height: 360,
      top: 0,
      left: 0,
      right: 640,
      bottom: 360,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  Object.defineProperty(video, "readyState", { configurable: true, value: 2 });
  Object.defineProperty(video, "videoWidth", { configurable: true, value: 1280 });
  Object.defineProperty(video, "videoHeight", { configurable: true, value: 720 });
  container.append(video);
  document.body.append(container);
  return video;
}

afterEach(() => {
  vi.useRealTimers();
  messageListeners.clear();
  browserMock.runtime.sendMessage.mockClear();
  document.body.replaceChildren();
  document
    .querySelectorAll(
      '[data-imt="subtitle-overlay"], [data-byok="asr-toast"], [data-byok="video-asr-btn"], script[data-imt="subtitle-main"]',
    )
    .forEach((el) => el.remove());
});

describe("subtitle feature initialization", () => {
  it("handles the pre-translation toggle message and persists it", () => {
    const dispose = initSubtitles({
      config: {
        subtitle: { youtube: true },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText: vi.fn(),
    } as unknown as FeatureContext);
    for (const listener of messageListeners) {
      listener({ type: TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE });
    }
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: {
        subtitle: expect.objectContaining({ preTranslation: false }),
      },
    });
    dispose();
  });

  it("shifts subtitle timing offset without re-translating cached cues and guards editable inputs", async () => {
    const video = document.createElement("video");
    const trackEl = document.createElement("track");
    trackEl.kind = "subtitles";
    Object.defineProperty(trackEl, "track", {
      configurable: true,
      value: {
        mode: "showing",
        cues: {
          0: { id: "c1", startTime: 2, endTime: 4, text: "Hello world." },
          length: 1,
        },
      },
    });
    video.append(trackEl);
    document.body.append(video);

    const translateText = vi.fn(async (text: string) => `ZH:${text}`);
    const dispose = initSubtitles({
      config: {
        subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText,
    } as unknown as FeatureContext);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(translateText).toHaveBeenCalledTimes(1);

    const overlay = document.querySelector<HTMLElement>(
      '[data-imt="subtitle-overlay"]',
    );
    expect(overlay).not.toBeNull();
    const root = overlay!.shadowRoot!;

    // At t = 2.5s (original 2..4s), cue is visible with cached translation
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.5 });
    video.dispatchEvent(new Event("timeupdate"));
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shift +0.5s via Alt+] (cue now 2.5..4.5s -> at t = 2.2s hidden, at t = 4.2s visible)
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(true);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 4.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shortcuts fired inside an <input> must be ignored
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    // Offset remains +0.5s (4.2s still visible; if it shifted to +1.0s, 2.7s wouldn't show)
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.6 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Reset with Alt+\ back to 0s without calling translateText again
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "Backslash", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Bilingual SRT export includes UTF-8 BOM
    const srt = buildBilingualSrtWithBom([
      { id: "c1", start: 2, end: 4, text: "Hello world.", translation: "ZH:Hello world." },
    ]);
    expect(srt.startsWith("\uFEFF1\n00:00:02,000 --> 00:00:04,000\n")).toBe(true);
    expect(srt).toContain("Hello world.\nZH:Hello world.");

    dispose();
  });

  it("suppresses subtitles and AI 字幕 ASR overlay when hostname is in neverTranslateSites", () => {
    const restoreUrl = setTestUrl("https://www.youtube.com/watch?v=never123");
    try {
      createPlayableVideo();
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: ["www.youtube.com"],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);

      expect(document.querySelector('[data-byok="video-asr-btn"]')).toBeNull();
      expect(document.querySelector('script[data-imt="subtitle-main"]')).toBeNull();
      dispose();
    } finally {
      restoreUrl();
    }
  });

  it("does not mount AI 字幕 pill on bilibili.com and domestic CN sites for zh-CN unless alwaysTranslateSites overrides, while still mounting on YouTube", () => {
    expect(isDomesticChineseVideoSite("www.bilibili.com")).toBe(true);
    expect(isDomesticChineseVideoSite("v.qq.com")).toBe(true);
    expect(isDomesticChineseVideoSite("video.example.cn")).toBe(true);
    expect(isDomesticChineseVideoSite("www.youtube.com")).toBe(false);
    expect(isDomesticChineseVideoSite("www.nicovideo.jp")).toBe(false);

    // 1) Bilibili + zh-CN -> NO AI 字幕 pill
    const restoreBili = setTestUrl("https://www.bilibili.com/video/BV1test");
    try {
      createPlayableVideo();
      const disposeBili = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(document.querySelector('[data-byok="video-asr-btn"]')).toBeNull();
      disposeBili();

      // 2) Bilibili + zh-CN + alwaysTranslateSites override -> mounts AI 字幕 pill
      const disposeBiliAlways = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: ["bilibili.com"],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(
        document.querySelector('[data-byok="video-asr-btn"]'),
      ).not.toBeNull();
      disposeBiliAlways();
    } finally {
      restoreBili();
      document.body.replaceChildren();
    }

    // 3) YouTube + zh-CN (even with zh-CN <html lang>) -> mounts AI 字幕 pill
    const prevLang = document.documentElement.lang;
    document.documentElement.lang = "zh-CN";
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=yt123");
    try {
      createPlayableVideo();
      const disposeYt = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(
        document.querySelector('[data-byok="video-asr-btn"]'),
      ).not.toBeNull();
      disposeYt();
    } finally {
      document.documentElement.lang = prevLang;
      restoreYt();
    }
  });

  it("triggers a one-shot YouTube caption probe after 2.5s when CC is already ON and captures ytInitialPlayerResponse tracks", async () => {
    vi.useFakeTimers();
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=abc123");
    const postSpy = vi.spyOn(window, "postMessage");
    try {
      createPlayableVideo();
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "true");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      // Mark the injected main-world script as loaded
      const script = document.querySelector<HTMLScriptElement>(
        'script[data-imt="subtitle-main"]',
      );
      expect(script).not.toBeNull();
      script!.dispatchEvent(new Event("load"));

      postSpy.mockClear();
      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS - 100);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );

      vi.advanceTimersByTime(150);
      expect(postSpy).toHaveBeenCalledWith(
        {
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "abc123",
        },
        "*",
      );

      // Should NOT probe a second time for the same video
      postSpy.mockClear();
      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS * 2);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );

      dispose();
    } finally {
      postSpy.mockRestore();
      restoreYt();
    }
  });

  it("does not trigger YouTube caption probe when CC button aria-pressed is false", () => {
    vi.useFakeTimers();
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=ccoff99");
    const postSpy = vi.spyOn(window, "postMessage");
    try {
      createPlayableVideo();
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "false");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);

      const script = document.querySelector<HTMLScriptElement>(
        'script[data-imt="subtitle-main"]',
      );
      script?.dispatchEvent(new Event("load"));
      postSpy.mockClear();

      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS * 3);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );
      dispose();
    } finally {
      postSpy.mockRestore();
      restoreYt();
    }
  });

  it("replays a captured subtitle track once <video> mounts asynchronously", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=latevid1");
    try {
      const translateText = vi.fn(async (text: string) => `ZH:${text}`);
      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText,
      } as unknown as FeatureContext);

      // Capture arrives BEFORE <video> is in the DOM
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=latevid1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  {
                    tStartMs: 1000,
                    dDurationMs: 2000,
                    segs: [{ utf8: "Early caption cue" }],
                  },
                ],
              }),
            },
          },
        }),
      );

      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      // Now <video> mounts dynamically
      createPlayableVideo();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(
        document.querySelector('[data-imt="subtitle-overlay"]'),
      ).not.toBeNull();
      expect(translateText).toHaveBeenCalledTimes(1);

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("excludes decorative muted autoplay loop videos from ASR pill and cleans up detached SPA video sessions", async () => {
    const restoreUrl = setTestUrl("https://www.twitch.tv/videos/98765");
    try {
      const decorative = createPlayableVideo();
      decorative.loop = true;
      decorative.muted = true;
      decorative.controls = false;

      const normal = createPlayableVideo();
      const trackEl = document.createElement("track");
      trackEl.kind = "subtitles";
      Object.defineProperty(trackEl, "track", {
        configurable: true,
        value: {
          mode: "showing",
          cues: {
            0: { id: "c1", startTime: 0, endTime: 2, text: "Stream caption." },
            length: 1,
          },
        },
      });
      normal.append(trackEl);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: true,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      // Only the non-decorative video gets an ASR pill
      expect(document.querySelectorAll('[data-byok="video-asr-btn"]')).toHaveLength(1);
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).not.toBeNull();

      // Detaching the <video> on a non-YouTube SPA disposes the subtitle session & overlay
      normal.remove();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      dispose();
    } finally {
      restoreUrl();
    }
  });
});
